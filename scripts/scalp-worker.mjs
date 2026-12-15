#!/usr/bin/env node
/**
 * Durable scalp worker — polls /api/worker/tick so the desk need not stay open.
 *
 *   CRAB_WORKER_URL=http://localhost:3000 CRAB_WORKER_SECRET=... npm run worker
 */
const url = (process.env.CRAB_WORKER_URL || "http://127.0.0.1:3000").replace(
  /\/$/,
  "",
);
const secret = process.env.CRAB_WORKER_SECRET || "";
const ms = Math.max(8_000, Number(process.env.CRAB_AGENT_TICK_MS || 12_000) || 12_000);

async function tick() {
  const headers = { "Content-Type": "application/json" };
  if (secret) headers["x-crab-worker-secret"] = secret;
  const res = await fetch(`${url}/api/worker/tick`, {
    method: "POST",
    headers,
  });
  const body = await res.text();
  const stamp = new Date().toISOString();
  if (!res.ok) {
    console.error(stamp, res.status, body.slice(0, 400));
    return;
  }
  try {
    const json = JSON.parse(body);
    console.log(
      stamp,
      `desks=${json.count ?? "?"} entries=${(json.results || [])
        .map((r) => (r.entries || []).length)
        .reduce((a, b) => a + b, 0)} exits=${(json.results || [])
        .map((r) => (r.exits || []).length)
        .reduce((a, b) => a + b, 0)}`,
    );
  } catch {
    console.log(stamp, body.slice(0, 200));
  }
}

console.log(`[crab-worker] ${url}/api/worker/tick every ${ms}ms`);
await tick();
setInterval(() => {
  void tick();
}, ms);
