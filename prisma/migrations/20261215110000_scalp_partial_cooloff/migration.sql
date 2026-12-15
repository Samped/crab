-- AlterTable
ALTER TABLE "AgentState" ADD COLUMN "consecLosses" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentState" ADD COLUMN "cooloffUntil" DATETIME;
ALTER TABLE "AgentState" ADD COLUMN "vaultPubkey" TEXT;

-- AlterTable
ALTER TABLE "Position" ADD COLUMN "partialTaken" BOOLEAN NOT NULL DEFAULT false;
