import { NextResponse } from "next/server";
import { buildSignInMessage, issueNonce } from "@/lib/auth";

export async function POST(req: Request) {
  const { wallet } = await req.json();
  if (!wallet || typeof wallet !== "string") {
    return NextResponse.json({ error: "wallet required" }, { status: 400 });
  }
  const nonce = issueNonce(wallet);
  const message = buildSignInMessage(wallet, nonce);
  return NextResponse.json({ nonce, message });
}
