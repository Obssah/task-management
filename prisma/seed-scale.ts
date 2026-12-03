/**
 * Seed-scale data for the load test (SPEC.md §12, §13.6): tops the demo organization up to
 * 500 people and 100,000 tasks, with assignees, comments, audit entries and activity rows in
 * proportion. Run it on a database that already has the demo seed, never on production:
 *
 *   DATABASE_URL=…/taskmgmt_scale pnpm db:seed && DATABASE_URL=…/taskmgmt_scale pnpm db:seed:scale
 *
 * Bulk rows are made by Postgres itself (generate_series), so it finishes in about a minute.
 * Running it twice is refused: the scale workspace already exists.
 */
import { PrismaClient } from "@prisma/client";
import { snapshotOrg } from "../src/server/kpi/facts";
import { createDefaultWorkflow } from "../src/server/workflow";

/** Same id as prisma/seed.ts (importing it would run the demo seed). */
const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

const USERS = 500;
const TASKS = 100_000;
const PROJECTS = 50;
const WORKSPACE = "Scale test";

const db = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run in production.");
  if (await db.workspace.findFirst({ where: { orgId: DEMO_ORG_ID, name: WORKSPACE } }))
    throw new Error(`"${WORKSPACE}" already exists; use a fresh database.`);

  const started = Date.now();
  const have = await db.user.count({ where: { orgId: DEMO_ORG_ID } });
  const extra = Math.max(0, USERS - have);

  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        insert into users (id, org_id, email, name, email_verified, org_role, timezone, privacy_notice_at, updated_at)
        select gen_random_uuid(), ${DEMO_ORG_ID}::uuid, 'person' || g || '@scale.test',
               'Scale Person ' || g, true, 'MEMBER', 'Africa/Addis_Ababa', now(), now()
        from generate_series(1, ${extra}::int) g`;

      const ws = await tx.workspace.create({
        data: {
          orgId: DEMO_ORG_ID,
          name: WORKSPACE,
          visibility: "PUBLIC",
          timezone: "Africa/Addis_Ababa",
        },
      });
      const statuses = await createDefaultWorkflow(tx, DEMO_ORG_ID, ws.id);
      // Every person is a member; the demo Admin and Manager manage it.
      await tx.$executeRaw`
        insert into workspace_memberships (id, org_id, workspace_id, user_id, role)
        select gen_random_uuid(), ${DEMO_ORG_ID}::uuid, ${ws.id}::uuid, u.id,
               (case when u.email in ('admin@demo.test', 'manager@demo.test') then 'MANAGER' else 'MEMBER' end)::"WorkspaceRole"
        from users u where u.org_id = ${DEMO_ORG_ID}::uuid and u.deactivated_at is null
          and u.email not in ('guest@demo.test', 'superadmin@demo.test')`;

      await tx.$executeRaw`
        insert into projects (id, org_id, workspace_id, name, key, next_number)
        select gen_random_uuid(), ${DEMO_ORG_ID}::uuid, ${ws.id}::uuid, 'Scale project ' || p,
               'S' || lpad(p::text, 2, '0'), ${TASKS / PROJECTS + 1}::int
        from generate_series(1, ${PROJECTS}::int) p`;

      // Tasks: spread over statuses (most open), priorities and due dates; 1 in 10 is a subtask
      // of the task before it. People are picked by a stable hash so runs are comparable.
      const ids = Object.values(statuses);
      await tx.$executeRaw`
        with people as (
          select id, row_number() over (order by email) - 1 as n
          from users where org_id = ${DEMO_ORG_ID}::uuid
            and (email like '%@scale.test' or email in ('admin@demo.test', 'member@demo.test', 'manager@demo.test'))
        ), np as (select count(*) as c from people),
        proj as (select id, row_number() over (order by key) - 1 as n from projects where workspace_id = ${ws.id}::uuid)
        insert into tasks (id, org_id, project_id, number, title, description_text, status_id, priority,
                           reporter_id, accountable_assignee_id, due_at, estimate_baseline_min,
                           estimate_current_min, created_at, updated_at)
        select gen_random_uuid(), ${DEMO_ORG_ID}::uuid, proj.id, (g / ${PROJECTS}::int) + 1,
               'Scale task ' || g || ': ' || (array['Prepare','Review','Update','Fix','Draft','Check'])[1 + g % 6]
                 || ' ' || (array['invoice batch','landing copy','vendor list','release notes','KPI sheet','onboarding guide'])[1 + (g / 6) % 6],
               'Generated for the load test. Task number ' || g || '.',
               (${ids}::uuid[])[1 + (case when g % 10 < 3 then 1 when g % 10 < 6 then 2 when g % 10 < 7 then 3 when g % 10 < 8 then 4 else 6 + g % 2 end)],
               (array['LOW','MEDIUM','MEDIUM','HIGH','URGENT'])[1 + g % 5]::"Priority",
               r.id, a.id,
               case when g % 3 = 0 then null else now() + ((g % 90) - 30) * interval '1 day' end,
               case when g % 4 = 0 then null else 30 * (1 + g % 16) end,
               case when g % 4 = 0 then null else 30 * (1 + g % 16) end,
               now() - (g % 400) * interval '1 day', now() - (g % 40) * interval '1 day'
        from generate_series(0, ${TASKS - 1}::int) g
        cross join np
        join proj on proj.n = g % ${PROJECTS}::int
        join people a on a.n = (g::bigint * 7919) % np.c
        join people r on r.n = (g::bigint * 104729) % np.c`;
      await tx.$executeRaw`
        update tasks t set parent_id = p.id
        from projects pr, tasks p
        where t.project_id = pr.id and pr.workspace_id = ${ws.id}::uuid
          and p.project_id = t.project_id and p.number = t.number - 1 and t.number % 10 = 0`;
      await tx.$executeRaw`
        update tasks t set completed_at = t.updated_at, first_active_at = t.created_at
        from statuses s where s.id = t.status_id and s.workspace_id = ${ws.id}::uuid and s.category = 'DONE'`;

      await tx.$executeRaw`
        insert into task_assignees (org_id, task_id, user_id)
        select org_id, id, accountable_assignee_id from tasks t
        where accountable_assignee_id is not null
          and project_id in (select id from projects where workspace_id = ${ws.id}::uuid)`;

      // Half the tasks have a comment; every task has its creation in the audit log.
      await tx.$executeRaw`
        insert into comments (id, org_id, task_id, author_id, body, body_text, created_at)
        select gen_random_uuid(), org_id, id, reporter_id,
               jsonb_build_object('type','doc','content', jsonb_build_array(jsonb_build_object('type','paragraph','content', jsonb_build_array(jsonb_build_object('type','text','text','Progress note for ' || title))))),
               'Progress note for ' || title, updated_at
        from tasks where number % 2 = 0
          and project_id in (select id from projects where workspace_id = ${ws.id}::uuid)`;
      await tx.$executeRaw`
        insert into audit_log (id, org_id, workspace_id, actor_id, action, entity_type, entity_id, changes, source, created_at)
        select gen_random_uuid(), org_id, ${ws.id}::uuid, reporter_id, 'task.create', 'task', id,
               jsonb_build_object('title', title), 'WEB', created_at
        from tasks where project_id in (select id from projects where workspace_id = ${ws.id}::uuid)`;
      await tx.$executeRaw`
        insert into task_activity (task_id, org_id, last_update_at, last_update_by, last_update)
        select id, org_id, updated_at, reporter_id, 'Created the task'
        from tasks where project_id in (select id from projects where workspace_id = ${ws.id}::uuid)`;
      await tx.$executeRaw`
        insert into user_activity (user_id, org_id, last_login_at, last_active_at)
        select id, org_id, now() - interval '1 day', now() - interval '1 hour'
        from users where org_id = ${DEMO_ORG_ID}::uuid and email like '%@scale.test'
        on conflict do nothing`;
    },
    { timeout: 600_000, maxWait: 10_000 },
  );

  // The base seed already closed the past days without this data; close them again with it,
  // so reports at scale read real snapshots (§9), as they would after the nightly job.
  const org = await db.organization.findUniqueOrThrow({
    where: { id: DEMO_ORG_ID },
    select: { id: true, timezone: true },
  });
  await db.kpiTaskFact.deleteMany({ where: { orgId: DEMO_ORG_ID } });
  await db.kpiTimeFact.deleteMany({ where: { orgId: DEMO_ORG_ID } });
  await db.kpiSnapshotDay.deleteMany({ where: { orgId: DEMO_ORG_ID } });
  await snapshotOrg(db, { id: org.id, timezone: org.timezone || "UTC" });

  await db.$executeRawUnsafe("analyze");
  const [users, tasks] = await Promise.all([
    db.user.count({ where: { orgId: DEMO_ORG_ID } }),
    db.task.count({ where: { project: { orgId: DEMO_ORG_ID } } }),
  ]);
  console.log(
    `Scale seed applied: ${users} people, ${tasks} tasks in ${((Date.now() - started) / 1000).toFixed(0)} s.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
