import { NextResponse } from "next/server";
import { runCrabAgent } from "@/lib/agent";


export async function POST(req: Request) {
  try {
    const body = await req.json();
    const message = String(body.message ?? "").trim();
    if (!message) {
      return NextResponse.json({ error: "message required" }, { status: 400 });
    }
    const reply = await runCrabAgent(message);
    return NextResponse.json({
      ...reply,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Agent failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
