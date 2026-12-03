/** Notification preferences (SPEC.md §8.1) and push subscriptions (§8.2). */
import type { DigestFrequency } from "@prisma/client";
import { TRIGGERS, TRIGGER_KINDS, channelsFor, type TriggerKind } from "@/lib/domain/notifications";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { isPushServiceUrl } from "@/lib/push-endpoint";

export interface TriggerRow {
  kind: TriggerKind;
  label: string;
  push: boolean;
  email: boolean;
  mandatory: boolean;
}

export interface MySettings {
  triggers: TriggerRow[];
  quietStart: string | null;
  quietEnd: string | null;
  digest: DigestFrequency;
  sound: boolean;
  workDays: number[];
  workStart: string;
  workEnd: string;
  awayUntil: string | null;
  pushDevices: number;
}

const toHHMM = (m: number | null | undefined) =>
  m == null
    ? null
    : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromHHMM = (s: unknown): number | null => {
  if (typeof s !== "string" || !/^\d{2}:\d{2}$/.test(s)) return null;
  const [h, m] = s.split(":").map(Number) as [number, number];
  return h < 24 && m < 60 ? h * 60 + m : null;
};

async function orgDefaults(orgId: string) {
  const rows = await prisma.orgNotificationDefault.findMany({ where: { orgId } });
  return new Map(rows.map((r) => [r.kind, r]));
}

export async function getMySettings(user: CurrentUser): Promise<MySettings> {
  const [s, defaults, devices] = await Promise.all([
    prisma.notificationSettings.findUnique({ where: { userId: user.id } }),
    orgDefaults(user.orgId),
    prisma.pushSubscription.count({ where: { userId: user.id } }),
  ]);
  const personal = (s?.channels ?? {}) as Record<string, { push?: boolean; email?: boolean }>;
  return {
    triggers: TRIGGER_KINDS.map((kind) => ({
      kind,
      label: TRIGGERS[kind].label,
      ...channelsFor(kind, personal, defaults.get(kind)),
    })),
    quietStart: toHHMM(s?.quietStartMin),
    quietEnd: toHHMM(s?.quietEndMin),
    digest: s?.digest ?? "NONE",
    sound: s?.sound ?? false,
    workDays: s?.workDays ?? [1, 2, 3, 4, 5],
    workStart: toHHMM(s?.workStartMin ?? 540)!,
    workEnd: toHHMM(s?.workEndMin ?? 1050)!,
    awayUntil: s?.awayUntil?.toISOString().slice(0, 10) ?? null,
    pushDevices: devices,
  };
}

export interface SettingsInput {
  channels?: Record<string, { push?: boolean; email?: boolean }>;
  quietStart?: string | null;
  quietEnd?: string | null;
  digest?: DigestFrequency;
  sound?: boolean;
  workDays?: number[];
  workStart?: string;
  workEnd?: string;
  awayUntil?: string | null;
}

export async function saveMySettings(
  user: CurrentUser,
  input: SettingsInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const data: Record<string, unknown> = {};
  if (input.channels) {
    const clean: Record<string, { push: boolean; email: boolean }> = {};
    for (const [k, v] of Object.entries(input.channels)) {
      if (!(k in TRIGGERS)) continue;
      clean[k] = { push: v.push === true, email: v.email === true };
    }
    data.channels = clean;
  }
  if (input.quietStart !== undefined || input.quietEnd !== undefined) {
    const qs = input.quietStart ? fromHHMM(input.quietStart) : null;
    const qe = input.quietEnd ? fromHHMM(input.quietEnd) : null;
    if ((qs === null) !== (qe === null))
      return { ok: false, error: "Set both the start and the end of quiet hours, or neither." };
    data.quietStartMin = qs;
    data.quietEndMin = qe;
  }
  if (input.digest) {
    if (!["NONE", "DAILY", "WEEKLY"].includes(input.digest))
      return { ok: false, error: "Choose a digest frequency." };
    data.digest = input.digest;
  }
  if (input.sound !== undefined) data.sound = input.sound === true;
  if (input.workDays) {
    const days = [
      ...new Set(input.workDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
    ];
    data.workDays = days.sort();
  }
  if (input.workStart !== undefined || input.workEnd !== undefined) {
    const ws = fromHHMM(input.workStart);
    const we = fromHHMM(input.workEnd);
    if (ws === null || we === null || we <= ws)
      return { ok: false, error: "Working hours must end after they start." };
    data.workStartMin = ws;
    data.workEndMin = we;
  }
  if (input.awayUntil !== undefined) {
    if (input.awayUntil && !/^\d{4}-\d{2}-\d{2}$/.test(input.awayUntil))
      return { ok: false, error: "Enter a valid date." };
    data.awayUntil = input.awayUntil ? new Date(`${input.awayUntil}T23:59:59Z`) : null;
  }
  await prisma.notificationSettings.upsert({
    where: { userId: user.id },
    create: { userId: user.id, orgId: user.orgId, ...data },
    update: data,
  });
  return { ok: true };
}

export async function getOrgDefaults(user: CurrentUser) {
  const defaults = await orgDefaults(user.orgId);
  return TRIGGER_KINDS.map((kind) => {
    const t = TRIGGERS[kind] as (typeof TRIGGERS)[TriggerKind] & { mandatoryByDefault?: boolean };
    const d = defaults.get(kind);
    return {
      kind,
      label: t.label,
      push: d?.push ?? t.push,
      email: d?.email ?? t.email,
      mandatory: d ? d.mandatory && t.canBeMandatory : !!t.mandatoryByDefault,
      canBeMandatory: t.canBeMandatory,
    };
  });
}

/** §8.1: the Admin sets defaults and can make some triggers mandatory. */
export async function saveOrgDefaults(
  user: CurrentUser,
  rows: { kind: string; push: boolean; email: boolean; mandatory: boolean }[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (user.orgRole !== "ADMIN" && user.orgRole !== "SUPER_ADMIN")
    return { ok: false, error: "Only Admins can change notification defaults." };
  await prisma.$transaction(async (tx) => {
    for (const r of rows) {
      if (!(r.kind in TRIGGERS)) continue;
      const t = TRIGGERS[r.kind as TriggerKind];
      const data = {
        push: r.push === true,
        email: r.email === true,
        mandatory: t.canBeMandatory && r.mandatory === true,
      };
      await tx.orgNotificationDefault.upsert({
        where: { orgId_kind: { orgId: user.orgId, kind: r.kind } },
        create: { orgId: user.orgId, kind: r.kind, ...data },
        update: data,
      });
    }
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "org.notification_defaults",
      entityType: "organization",
      entityId: user.orgId,
      changes: { rows },
      source: "WEB",
    });
  });
  return { ok: true };
}

export async function savePushSubscription(
  user: CurrentUser,
  sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } },
  userAgent: string | null,
): Promise<boolean> {
  const endpoint = typeof sub.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub.keys?.auth === "string" ? sub.keys.auth : "";
  if (!isPushServiceUrl(endpoint) || !p256dh || !auth) return false;
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: {
      orgId: user.orgId,
      userId: user.id,
      endpoint,
      p256dh,
      auth,
      userAgent: userAgent?.slice(0, 300) ?? null,
    },
    // A browser that changes hands (another person signs in) moves to that person.
    update: { userId: user.id, orgId: user.orgId, p256dh, auth },
  });
  return true;
}

export async function removePushSubscription(user: CurrentUser, endpoint: string): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { userId: user.id, endpoint } });
}
