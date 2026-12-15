import { NextRequest } from "next/server";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { prisma } from "./db";
import { randomToken, sha256Hex } from "./crypto";

const SESSION_DAYS = 14;
const NONCE_PREFIX = "Crab Alpha Desk wants you to sign in.\nNonce: ";

export function buildSignInMessage(wallet: string, nonce: string) {
  return `${NONCE_PREFIX}${nonce}\nWallet: ${wallet}\nIssued At: ${new Date().toISOString()}`;
}

export function verifyWalletSignature(params: {
  wallet: string;
  message: string;
  signatureBase58: string;
}): boolean {
  try {
    const pubkey = bs58.decode(params.wallet);
    const message = new TextEncoder().encode(params.message);
    const signature = bs58.decode(params.signatureBase58);
    return nacl.sign.detached.verify(message, signature, pubkey);
  } catch {
    return false;
  }
}

export async function createSession(wallet: string) {
  const user = await prisma.user.upsert({
    where: { wallet },
    create: { wallet },
    update: {},
  });

  // Ensure personal desk
  let membership = await prisma.deskMember.findFirst({
    where: { userId: user.id },
    include: { desk: true },
  });

  if (!membership) {
    const slug = `desk-${wallet.slice(0, 6).toLowerCase()}-${user.id.slice(-4)}`;
    const desk = await prisma.desk.create({
      data: {
        name: "Personal Desk",
        slug,
        members: { create: { userId: user.id, role: "ADMIN" } },
        riskPolicy: { create: {} },
        agentState: { create: {} },
      },
    });
    membership = await prisma.deskMember.findFirstOrThrow({
      where: { deskId: desk.id, userId: user.id },
      include: { desk: true },
    });
  }

  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await prisma.authSession.create({
    data: {
      userId: user.id,
      tokenHash: sha256Hex(token),
      expiresAt,
    },
  });

  return {
    token,
    expiresAt,
    user: { id: user.id, wallet: user.wallet },
    desk: {
      id: membership.desk.id,
      name: membership.desk.name,
      slug: membership.desk.slug,
      role: membership.role,
    },
  };
}

export async function getSessionUser(req: NextRequest) {
  const header = req.headers.get("authorization");
  const cookie = req.cookies.get("crab_session")?.value;
  const token = header?.startsWith("Bearer ")
    ? header.slice(7)
    : cookie || null;
  if (!token) return null;

  const session = await prisma.authSession.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session.user;
}

export async function requireUser(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}

export async function getUserDesk(userId: string, deskId?: string) {
  const membership = await prisma.deskMember.findFirst({
    where: deskId ? { userId, deskId } : { userId },
    include: {
      desk: {
        include: {
          riskPolicy: true,
          sessionWallet: true,
          agentState: true,
        },
      },
    },
    orderBy: { desk: { createdAt: "asc" } },
  });
  if (!membership) throw new Error("NO_DESK");
  return membership;
}

const NONCE_MS = 5 * 60 * 1000;

export async function issueNonce(wallet: string) {
  const nonce = randomToken(16);
  const expiresAt = new Date(Date.now() + NONCE_MS);
  await prisma.loginNonce.upsert({
    where: { wallet },
    create: { wallet, nonce, expiresAt },
    update: { nonce, expiresAt },
  });
  return nonce;
}

export async function consumeNonce(wallet: string, nonce: string) {
  const row = await prisma.loginNonce.findUnique({ where: { wallet } });
  if (!row || row.expiresAt < new Date() || row.nonce !== nonce) return false;
  await prisma.loginNonce.delete({ where: { wallet } });
  return true;
}
