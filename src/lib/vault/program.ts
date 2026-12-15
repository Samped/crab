import { PublicKey } from "@solana/web3.js";

/** Placeholder until `npm run vault:deploy` writes the real program id. */
export const CRAB_VAULT_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_CRAB_VAULT_PROGRAM_ID ||
    "DV7c5f5QPeTUVw78BzGsXoC84rDKgjVb7gMDaKCEznjq",
);

export function vaultPda(owner: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), owner.toBuffer()],
    CRAB_VAULT_PROGRAM_ID,
  );
}
