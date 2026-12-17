import {
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { audit } from "../audit";
import { getConnection } from "../jupiter";
import { loadSessionKeypair } from "../session-wallet";

/** Leave enough for the network fee so the send itself can land. */
const FEE_RESERVE_LAMPORTS = 10_000;

export async function withdrawSessionSol(params: {
  deskId: string;
  to: string;
  amountSol: number;
}) {
  let toPk: PublicKey;
  try {
    toPk = new PublicKey(params.to);
  } catch {
    throw new Error("destination address is invalid");
  }

  const kp = await loadSessionKeypair(params.deskId);
  if (kp.publicKey.equals(toPk)) {
    throw new Error("destination is the agent wallet");
  }

  const lamports = Math.round(params.amountSol * LAMPORTS_PER_SOL);
  if (!Number.isFinite(lamports) || lamports <= 0) {
    throw new Error("amount must be greater than 0");
  }

  const connection = getConnection();
  const balance = await connection.getBalance(kp.publicKey, "confirmed");
  const max = balance - FEE_RESERVE_LAMPORTS;
  if (max <= 0) {
    throw new Error("agent wallet has no SOL to withdraw");
  }
  if (lamports > max) {
    throw new Error(
      `max withdraw is ${(max / LAMPORTS_PER_SOL).toFixed(6)} SOL`,
    );
  }

  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: kp.publicKey,
      toPubkey: toPk,
      lamports,
    }),
  );
  const signature = await sendAndConfirmTransaction(connection, tx, [kp], {
    commitment: "confirmed",
  });

  await audit(params.deskId, "session_wallet.withdraw", {
    to: toPk.toBase58(),
    lamports,
    signature,
  });

  return { signature, amountSol: lamports / LAMPORTS_PER_SOL };
}
