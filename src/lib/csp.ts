/**
 * Content-Security-Policy (SPEC.md §12, OWASP A03/A05). Scripts run only with the per-request
 * nonce, so injected markup can't execute even if it got past sanitising. Styles allow inline
 * attributes (React `style={…}` can't carry a nonce); they can't run code.
 */
export function buildCsp(nonce: string, opts: { realtimeUrl?: string; dev?: boolean } = {}) {
  const connect = ["'self'"];
  if (opts.realtimeUrl) {
    try {
      const u = new URL(opts.realtimeUrl);
      connect.push(u.origin, `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`);
    } catch {
      // A malformed URL adds nothing; realtime then fails closed.
    }
  }
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'strict-dynamic' lets the nonced Next.js loader pull in its own chunks.
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(opts.dev ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'"],
    "connect-src": connect,
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "frame-ancestors": ["'none'"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}
