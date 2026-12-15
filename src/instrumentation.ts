export async function register() {
  if (process.env.NEXT_RUNTIME === "edge") return;
  if (process.env.CRAB_AGENT_SCHEDULER === "0") return;
  const { startAgentScheduler } = await import("./lib/agent/scheduler");
  startAgentScheduler();
}
