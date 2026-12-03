/** Runs once when the web server starts (Next.js instrumentation hook). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertDeployEnv } = await import("./server/env-check");
    assertDeployEnv("web");
  }
}
