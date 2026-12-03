import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/misc";
import { EVENTS } from "@/lib/domain/integration-events";
import { openApiDocument } from "@/server/api/openapi";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "API documentation" };

type Param = { name: string; in: string; required?: boolean; description?: string };
type Op = { summary: string; parameters?: Param[]; requestBody?: unknown };

const METHOD_STYLE: Record<string, string> = {
  get: "bg-accent-subtle text-accent-text",
  post: "bg-success-subtle text-success",
  patch: "bg-warning-subtle text-warning",
  delete: "bg-danger-subtle text-danger",
};

function Code({ children }: { children: string }) {
  return (
    // Focusable so keyboard users can scroll long lines (axe: scrollable-region-focusable).
    <pre
      tabIndex={0}
      className="bg-bg-muted overflow-x-auto rounded-md p-3 text-xs leading-relaxed"
    >
      <code>{children}</code>
    </pre>
  );
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-16 text-base font-semibold">
      {children}
    </h2>
  );
}

/**
 * Human-readable API reference (SPEC.md §10), generated from the same OpenAPI document the API
 * serves at /api/v1/openapi.json, so the two can't disagree.
 */
export default async function Page() {
  await requireUser();
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const doc = openApiDocument(base);
  const paths = Object.entries(doc.paths as Record<string, Record<string, Op>>);
  const props = (body: unknown): string[] => {
    const schema = (body as { content?: { "application/json"?: { schema?: unknown } } })?.content?.[
      "application/json"
    ]?.schema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
    if (!schema?.properties) return [];
    return Object.keys(schema.properties).map((k) => (schema.required?.includes(k) ? `${k}*` : k));
  };
  const toc = [
    ["start", "Getting started"],
    ["errors", "Errors"],
    ["writes", "Safe retries"],
    ["paging", "Pages and limits"],
    ["endpoints", "Endpoints"],
    ["webhooks", "Webhooks"],
  ];

  return (
    <div>
      <PageHeader
        title="API documentation"
        meta="v1"
        actions={
          <a
            href="/api/v1/openapi.json"
            className="text-accent-text text-sm font-medium hover:underline"
          >
            OpenAPI 3.1 (JSON)
          </a>
        }
      />
      <div className="mx-auto flex max-w-5xl gap-10 px-4 py-6 sm:px-6">
        <nav aria-label="On this page" className="hidden w-40 shrink-0 lg:block">
          <ul className="sticky top-4 space-y-1 text-sm">
            {toc.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="text-fg-muted hover:text-fg">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1 space-y-10 text-sm leading-relaxed">
          <section aria-labelledby="start" className="space-y-3">
            <H2 id="start">Getting started</H2>
            <p className="text-fg-muted">{doc.info.description}</p>
            <ol className="text-fg-muted list-decimal space-y-1 pl-5">
              <li>
                Create a token in{" "}
                <Link
                  href="/settings/developer"
                  className="text-accent-text underline underline-offset-2"
                >
                  Settings → Developer
                </Link>
                . Pick <b>read</b>, or <b>read</b> and <b>write</b>.
              </li>
              <li>Send it in the Authorization header with every request.</li>
            </ol>
            <Code>{`curl ${base}/api/v1/tasks?assigneeId=me \\
  -H "Authorization: Bearer tm_…"`}</Code>
          </section>

          <section aria-labelledby="errors" className="space-y-3">
            <H2 id="errors">Errors</H2>
            <p className="text-fg-muted">
              Errors are JSON with a stable <code>code</code> and a readable <code>message</code>;
              input errors name the <code>field</code>.
            </p>
            <Code>{`{ "error": { "code": "invalid_field", "message": "\\"title\\" is required.", "field": "title" } }`}</Code>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {Object.entries({
                "401": "Missing, invalid, expired or revoked token",
                "403": "The token lacks the scope, or you aren’t allowed to do this",
                "404": "Not found, or not visible to you (the two look the same)",
                "409": "Someone changed it since you read it: fetch it and try again",
                "422": "Invalid input or a workflow rule, such as a reason for Blocked",
                "429": "Too many requests: wait for Retry-After seconds",
              }).map(([code, text]) => (
                <div key={code} className="contents">
                  <dt className="tabular font-medium">{code}</dt>
                  <dd className="text-fg-muted">{text}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="writes" className="space-y-3">
            <H2 id="writes">Safe retries</H2>
            <p className="text-fg-muted">
              Send an <code>Idempotency-Key</code> header with any write. If the network drops and
              you retry with the same key within 24 hours, you get the first response back (marked{" "}
              <code>Idempotent-Replayed: true</code>) and nothing happens twice. Task changes take
              the <code>version</code> you read; if someone changed the task since, the answer is
              409.
            </p>
          </section>

          <section aria-labelledby="paging" className="space-y-3">
            <H2 id="paging">Pages and limits</H2>
            <p className="text-fg-muted">
              Lists return <code>data</code> and <code>nextCursor</code>; pass the cursor back until
              it’s <code>null</code>. Each token can make 600 requests a minute.
            </p>
          </section>

          <section aria-labelledby="endpoints" className="space-y-3">
            <H2 id="endpoints">Endpoints</H2>
            <ul className="divide-border border-border divide-y rounded-md border">
              {paths.flatMap(([path, ops]) =>
                Object.entries(ops).map(([method, op]) => {
                  const query = (op.parameters ?? []).filter((p) => p.in === "query");
                  const body = props(op.requestBody);
                  return (
                    <li key={`${method} ${path}`} className="space-y-1 px-3 py-2.5">
                      <p className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-xs font-semibold uppercase ${METHOD_STYLE[method] ?? ""}`}
                        >
                          {method}
                        </span>
                        <code className="font-medium">{path}</code>
                      </p>
                      <p className="text-fg-muted">{op.summary}</p>
                      {query.length > 0 && (
                        <p className="text-fg-subtle text-xs">
                          Query: {query.map((p) => p.name).join(", ")}
                        </p>
                      )}
                      {body.length > 0 && (
                        <p className="text-fg-subtle text-xs">
                          Body: {body.join(", ")} <span aria-hidden>(* required)</span>
                        </p>
                      )}
                    </li>
                  );
                }),
              )}
            </ul>
          </section>

          <section aria-labelledby="webhooks" className="space-y-3">
            <H2 id="webhooks">Webhooks</H2>
            <p className="text-fg-muted">
              Workspace managers add webhooks in workspace settings. We POST JSON to your HTTPS URL
              and retry with backoff until it answers 2xx. Each request is signed so you can tell it
              came from us:
            </p>
            <Code>{`X-Webhook-Id: <delivery id, the same on every retry>
X-Webhook-Timestamp: <unix seconds>
X-Webhook-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<body>" with your signing secret>`}</Code>
            <p className="text-fg-muted">
              Reject requests older than five minutes, and compare signatures in constant time.
              Events:
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {Object.entries(EVENTS).map(([name, text]) => (
                <div key={name} className="contents">
                  <dt>
                    <code>{name}</code>
                  </dt>
                  <dd className="text-fg-muted">{text}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
