/**
 * Who is acting, carried through a request or job without threading it through every service
 * call: the audit source (§6.3: web, API, automation, system) and, for automations, how deep
 * in a chain of rules this change is (§10: at most 3).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { AuditSource } from "@prisma/client";

export interface RunContext {
  source: AuditSource;
  /** 0 for a person's own change; n for a change made by the n-th rule in a chain. */
  depth: number;
  /** The API token or automation responsible, for the audit entry. */
  via?: { kind: "token" | "automation" | "import"; id: string };
  /**
   * Bulk work (imports): still audited and still live on open boards, but no per-row
   * notifications and no webhook/automation events, so a 500-row import doesn't flood
   * inboxes or Slack. The requester gets one summary instead.
   */
  quiet?: boolean;
}

const store = new AsyncLocalStorage<RunContext>();

export const runContext = () => store.getStore();
export const withContext = <T>(ctx: RunContext, fn: () => Promise<T>) => store.run(ctx, fn);
