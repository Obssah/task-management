"use client";

/** Calls to the attendance routes. Every answer is `ok` with data, or a sentence to show. */
export type Answer<T> = ({ ok: true } & T) | { ok: false; error: string; code?: string };

export async function call<T = object>(
  path: string,
  body?: unknown,
  method: "POST" | "PUT" | "GET" = "POST",
): Promise<Answer<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/attendance${path}`, {
      method,
      cache: "no-store",
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, error: "You’re offline. Check your connection and try again." };
  }
  const data = (await res.json().catch(() => null)) as
    (Partial<{ ok: boolean; error: string; code: string }> & T) | null;
  if (res.ok && data?.ok) return data as { ok: true } & T;
  return {
    ok: false,
    error:
      data?.error ??
      (res.status === 401
        ? "You’re signed out. Sign in and try again."
        : "That didn’t work. Try again."),
    ...(data?.code ? { code: data.code } : {}),
  };
}

/** Why the phone's own passkey prompt failed, in words (the browser only gives a name). */
export function passkeyProblem(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "InvalidStateError") return "This phone is already registered.";
  if (name === "NotAllowedError" || name === "AbortError")
    return "The check was cancelled or took too long. Try again.";
  if (name === "NotSupportedError" || name === "SecurityError")
    return "This browser can’t do the check. Open this page in your phone’s normal browser, with a screen lock switched on.";
  return "Your phone could not finish the check. Try again.";
}
