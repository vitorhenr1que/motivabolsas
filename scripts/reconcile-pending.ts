import { prisma } from "../src/app/services/prisma";
import { registerInterPayment } from "../src/app/lib/payment-period";
import { connectInter, failure, reference } from "../src/app/lib/inter-charge";
import { setTimeout as wait } from "node:timers/promises";

async function main() {
  const apply = process.argv.includes("--apply");
  const pending = await prisma.scholarshipCharge.findMany({
    where: {
      paidAt: null, openKey: { not: null }, codigoSolicitacao: { not: null },
      scholarship: { confirmedAt: null, user: { scholarshipReview: false } },
    },
    select: {
      codigoSolicitacao: true,
      scholarship: { select: { user: { select: { cpf: true } } } },
    },
  });
  console.log("[inter.reconcile] start", { apply, count: pending.length });
  let lookup: Awaited<ReturnType<typeof connectInter>> | undefined;
  let expires = 0;
  let confirmed = 0;
  for (const row of pending) {
    const code = row.codigoSolicitacao!;
    const ref = reference(code);
    let stage = "auth";
    try {
      if (!lookup || Date.now() >= expires) {
        lookup = await connectInter(new Request("http://localhost"));
        expires = Date.now() + 240000;
      }
      stage = "lookup";
      const charge = await lookup(code);
      console.log("[inter.reconcile] verified", { ref, status: charge.situacao });
      if (!["RECEBIDO", "MARCADO_RECEBIDO"].includes(charge.situacao)) continue;
      stage = "identity";
      const cpf = row.scholarship.user.cpf.replace(/\D/g, "");
      if (cpf.length !== 11 || charge.seuNumero?.replace(/\D/g, "") !== cpf)
        throw new Error("Identificação divergente");
      if (!apply) continue;
      stage = "database";
      const result = await registerInterPayment(code, charge.seuNumero);
      if (result) confirmed++;
      console.log("[inter.reconcile] payment", { ref, confirmed: !!result });
    } catch (error) {
      const details = failure(error);
      console.error("[inter.reconcile] failed", { ref, stage, ...details });
      process.exitCode = 1;
      if (stage === "auth" || details.status === 429) break;
      if (details.status === 401) expires = 0;
    } finally {
      await wait(1100);
    }
  }
  console.log("[inter.reconcile] complete", { confirmed });
}

main().catch(error => {
  console.error("[inter.reconcile] failed", failure(error));
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
