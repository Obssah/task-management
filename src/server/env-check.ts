/**
 * Refuse to start a deployed service with missing or placeholder secrets (SPEC.md §12,
 * OWASP A05). "Deployed" means APP_URL is HTTPS; local runs and CI use http://localhost and the
 * development values from .env.example.
 */
const PLACEHOLDERS = [/change-me/i, /dev-only/i, /example/i, /secret$/i];

export function envProblems(
  env: Record<string, string | undefined> = process.env,
  service: "web" | "realtime" | "worker" = "web",
): string[] {
  if (!env.APP_URL?.startsWith("https://")) return [];
  const problems: string[] = [];
  const need = (name: string, minLength = 32) => {
    const v = env[name];
    if (!v) problems.push(`${name} is not set`);
    else if (v.length < minLength || PLACEHOLDERS.some((p) => p.test(v)))
      problems.push(
        `${name} looks like a placeholder; use at least ${minLength} random characters`,
      );
  };
  need("REALTIME_SECRET");
  // Only during a key change; when present it is held to the same standard.
  if (service === "realtime" && env.REALTIME_SECRET_PREVIOUS) {
    need("REALTIME_SECRET_PREVIOUS");
    if (env.REALTIME_SECRET_PREVIOUS === env.REALTIME_SECRET)
      problems.push("REALTIME_SECRET_PREVIOUS is the same as REALTIME_SECRET");
  }
  if (service === "web") need("BETTER_AUTH_SECRET");
  // Decrypts webhook and chat URLs (Phase 8); the worker delivers, the web app stores.
  if (service !== "realtime") need("INTEGRATION_SECRET");
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is not set");
  if (!env.REDIS_URL) problems.push("REDIS_URL is not set");
  if (service === "web" && env.AUTH_RATE_LIMIT === "off")
    problems.push("AUTH_RATE_LIMIT=off is for the test suite only");
  return problems;
}

export function assertDeployEnv(service: "web" | "realtime" | "worker") {
  const problems = envProblems(process.env, service);
  if (problems.length) throw new Error(`Refusing to start ${service}:\n- ${problems.join("\n- ")}`);
}
