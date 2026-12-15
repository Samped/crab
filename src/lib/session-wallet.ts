import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { prisma } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { audit } from "./audit";

export async function ensureSessionWallet(deskId: string) {
  const existing = await prisma.sessionWallet.findUnique({ where: { deskId } });
  if (existing) return existing;

  const kp = Keypair.generate();
  const secret = bs58.encode(kp.secretKey);
  const wallet = await prisma.sessionWallet.create({
    data: {
      deskId,
      publicKey: kp.publicKey.toBase58(),
      encryptedSecret: encryptSecret(secret),
    },
  });
  await audit(deskId, "session_wallet.created", {
    publicKey: wallet.publicKey,
  });
  return wallet;
}

export async function loadSessionKeypair(deskId: string) {
  const wallet = await prisma.sessionWallet.findUnique({ where: { deskId } });
  if (!wallet) throw new Error("NO_SESSION_WALLET");
  const secret = decryptSecret(wallet.encryptedSecret);
  const bytes = bs58.decode(secret);
  return Keypair.fromSecretKey(bytes);
}

export async function getSessionPublicKey(deskId: string) {
  const wallet = await ensureSessionWallet(deskId);
  return wallet.publicKey;
}
