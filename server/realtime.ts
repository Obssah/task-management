import { createRealtimeServer } from "../src/server/realtime-server";
import { assertDeployEnv } from "../src/server/env-check";

async function main() {
  assertDeployEnv("realtime");
  const port = Number(process.env.REALTIME_PORT ?? 3001);
  const secret = process.env.REALTIME_SECRET;
  if (!secret) throw new Error("REALTIME_SECRET is required");

  const rt = await createRealtimeServer({
    redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
    secret,
    // Set only while REALTIME_SECRET changes (docs/operations.md, "Key rotation").
    previousSecret: process.env.REALTIME_SECRET_PREVIOUS || undefined,
    corsOrigin: process.env.APP_URL ?? "http://localhost:3000",
  });
  if (process.env.REALTIME_SECRET_PREVIOUS)
    console.log(
      JSON.stringify({
        level: "warn",
        msg: "accepting tokens signed with REALTIME_SECRET_PREVIOUS; remove it once web uses the new secret",
      }),
    );
  rt.http.listen(port, () =>
    console.log(JSON.stringify({ level: "info", msg: "realtime listening", port })),
  );

  // Graceful drain on deploy (SPEC.md §13.4): clients reconnect and re-sync.
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      console.log(JSON.stringify({ level: "info", msg: "realtime draining", signal: sig }));
      void rt.close().then(() => process.exit(0));
    });
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: "startup failed", err: String(err) }));
  process.exit(1);
});
