import { prisma } from "../services/prisma";

// O período identifica a emissão do documento. A assinatura vale para as renovações do aluno.
export function signedContractFor(userId: string) {
  return prisma.contract.findFirst({
    where: { userId, status: "SIGNED" },
    orderBy: { signedAt: "desc" },
    select: { id: true, status: true, signedAt: true, createdAt: true },
  });
}
