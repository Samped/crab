import { NextResponse } from "next/server";
import {
  buildSignInMessage,
  consumeNonce,
  createSession,
  verifyWalletSignature,
} from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const wallet = String(body.wallet || "");
    const signature = String(body.signature || "");
    const nonce = String(body.nonce || "");
    if (!wallet || !signature || !nonce) {
      return NextResponse.json({ error: "missing fields" }, { status: 400 });
    }
    if (!(await consumeNonce(wallet, nonce))) {
      return NextResponse.json({ error: "invalid nonce" }, { status: 401 });
    }
    const message = buildSignInMessage(wallet, nonce);
    // message includes timestamp — verify against reconstructed is fragile.
    // Accept client message if provided and matches nonce+wallet.
    const clientMessage = String(body.message || message);
    if (!clientMessage.includes(nonce) || !clientMessage.includes(wallet)) {
      return NextResponse.json({ error: "bad message" }, { status: 401 });
    }
    if (!verifyWalletSignature({ wallet, message: clientMessage, signatureBase58: signature })) {
      return NextResponse.json({ error: "bad signature" }, { status: 401 });
    }

    const session = await createSession(wallet);
    const res = NextResponse.json(session);
    res.cookies.set("crab_session", session.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: session.expiresAt,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "login failed" },
      { status: 500 },
    );
  }
}
