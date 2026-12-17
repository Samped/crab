"use client";

import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";

type PhantomProvider = {
  isPhantom?: boolean;
  publicKey?: { toBase58(): string } | null;
  isConnected?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58(): string };
  }>;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};

function getPhantom(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    phantom?: { solana?: PhantomProvider };
    solana?: PhantomProvider;
  };
  if (w.phantom?.solana) return w.phantom.solana;
  if (w.solana?.isPhantom) return w.solana;
  return null;
}

const FEE_RESERVE_LAMPORTS = 10_000;

export async function transferFromPhantom(params: {
  to: string;
  amountSol: number;
}) {
  const ph = getPhantom();
  if (!ph) throw new Error("Install Phantom, then connect again");
  const connected = ph.publicKey
    ? { publicKey: ph.publicKey }
    : await ph.connect({ onlyIfTrusted: false });
  const from = new PublicKey(connected.publicKey.toBase58());

  let toPk: PublicKey;
  try {
    toPk = new PublicKey(params.to.trim());
  } catch {
    throw new Error("destination address is invalid");
  }
  if (from.equals(toPk)) throw new Error("destination is this wallet");

  const lamports = Math.round(params.amountSol * LAMPORTS_PER_SOL);
  if (!Number.isFinite(lamports) || lamports <= 0) {
    throw new Error("amount must be greater than 0");
  }

  const connection = new Connection(
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
      "https://api.mainnet-beta.solana.com",
    "confirmed",
  );
  const balance = await connection.getBalance(from, "confirmed");
  const max = balance - FEE_RESERVE_LAMPORTS;
  if (max <= 0) throw new Error("connected wallet has no SOL to withdraw");
  if (lamports > max) {
    throw new Error(
      `max withdraw is ${(max / LAMPORTS_PER_SOL).toFixed(6)} SOL`,
    );
  }

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: from,
    blockhash,
    lastValidBlockHeight,
  }).add(
    SystemProgram.transfer({
      fromPubkey: from,
      toPubkey: toPk,
      lamports,
    }),
  );
  const signed = await ph.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    "confirmed",
  );
  return { signature, amountSol: lamports / LAMPORTS_PER_SOL };
}
