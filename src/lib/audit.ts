import { prisma } from "./db";

export async function audit(
  deskId: string,
  action: string,
  detail: Record<string, unknown> | string,
) {
  await prisma.auditLog.create({
    data: {
      deskId,
      action,
      detail: typeof detail === "string" ? detail : JSON.stringify(detail),
    },
  });
}
