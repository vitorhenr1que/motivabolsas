// A reviewed export is required. Neither registration dates nor the old counter prove a semester.
const fs = require("node:fs");
const { PrismaClient } = require("../src/generated/prisma");
const db = new PrismaClient();
const digits = (value) => String(value).replace(/\D/g, "");
const valid = (period) => /^\d{4}\.[12]$/.test(period);

async function reconcile(tx, students, apply) {
  const seen = new Set();
  const totals = {};
  for (const student of students) {
    const { userId, cpf, evidence, periods, operator } = student;
    if (!userId || !operator?.trim() || !evidence?.trim() || !Array.isArray(periods) || seen.has(userId))
      throw Error("Informe um cadastro único com responsável, evidência e períodos.");
    seen.add(userId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (digits(cpf).length !== 11 || digits(user.cpf) !== digits(cpf))
      throw Error("CPF divergente em " + userId);
    if ((user.currentPayment || user.renovacao > 0) && !periods.some((p) => p.confirmedAt))
      throw Error("Pagamento sem semestre comprovado em " + userId);
    const unique = new Set();
    for (const item of periods) {
      const { period, kind, confirmedAt, codigoSolicitacao: code, contractId, due } = item;
      if (!valid(period) || unique.has(period) || !["ADMISSION", "RENEWAL"].includes(kind))
        throw Error("Semestre ou tipo inválido em " + userId);
      unique.add(period);
      const paid = confirmedAt ? new Date(confirmedAt) : null;
      if ((paid && isNaN(paid.valueOf())) || (code && !/^\d{4}-\d{2}-\d{2}$/.test(due)))
        throw Error("Data inválida em " + userId);
      const old = await tx.scholarshipPeriod.findUnique({ where: { userId_period: { userId, period } } });
      if (old && (old.kind !== kind || (old.confirmedAt && !paid)))
        throw Error("Vínculo divergente em " + userId);
      const record = await tx.scholarshipPeriod.upsert({
        where: { userId_period: { userId, period } },
        create: { userId, period, kind, confirmedAt: paid, source: "IMPORT", operator, reason: evidence },
        update: old?.confirmedAt ? {} : { confirmedAt: paid, source: "IMPORT", operator, reason: evidence },
      });
      if (contractId) {
        const result = await tx.contract.updateMany({
          where: { id: contractId, userId, OR: [{ period: null }, { period }] },
          data: { period },
        });
        if (!result.count) throw Error("Contrato divergente em " + userId);
      }
      if (code) {
        const previous = await tx.paymentPeriod.findUnique({ where: { codigoSolicitacao: code } });
        if (previous && (!paid || (previous.period !== period && !item.correctPeriod)))
          throw Error("Confira o período original de " + code);
        const existing = await tx.scholarshipCharge.findUnique({ where: { codigoSolicitacao: code } });
        if (existing && (existing.scholarshipId !== record.id || (existing.paidAt && !paid)))
          throw Error("Cobrança divergente " + code);
        if (item.reservationId) {
          const bound = await tx.scholarshipCharge.updateMany({
            where: { id: item.reservationId, scholarshipId: record.id, codigoSolicitacao: null },
            data: { codigoSolicitacao: code },
          });
          if (!bound.count && existing?.id !== item.reservationId) throw Error("Reserva divergente");
        }
        const data = { paidAt: paid, openKey: paid || item.closed ? null : record.id };
        await tx.scholarshipCharge.upsert({
          where: { codigoSolicitacao: code },
          create: { ...data, codigoSolicitacao: code, scholarshipId: record.id, due },
          update: data,
        });
        if (paid) {
          await tx.paymentPeriod.upsert({
            where: { codigoSolicitacao: code },
            create: { codigoSolicitacao: code, period },
            update: {},
          });
          await tx.paymentReview.deleteMany({ where: { codigoSolicitacao: code } });
        }
      }
      if (paid) totals[period] = (totals[period] || 0) + 1;
    }
    await tx.user.update({ where: { id: userId }, data: { scholarshipReview: false } });
  }
  const review = await tx.user.count({ where: { scholarshipReview: true } });
  const report = { apply, students: students.length, confirmed: totals, review };
  if (!apply) throw Object.assign(Error("Simulação"), { report });
  return report;
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    const [students, payments, unmatched, charges] = await Promise.all([
      db.user.findMany({
        where: { scholarshipReview: true },
        select: {
          id: true,
          currentPayment: true,
          renovacao: true,
          contracts: { select: { id: true, period: true, status: true } },
        },
      }),
      db.paymentPeriod.findMany({ select: { codigoSolicitacao: true, period: true } }),
      db.paymentReview.findMany({ select: { codigoSolicitacao: true } }),
      db.scholarshipCharge.findMany({
        where: { OR: [{ duplicate: true }, { openKey: { not: null } }] },
        include: { scholarship: { select: { userId: true, period: true } } },
      }),
    ]);
    return { students, payments, unmatched, charges };
  }
  const transactional = await db.$queryRaw`SELECT TABLE_NAME FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = 'InnoDB'
    AND TABLE_NAME IN ('User','Contract','ScholarshipPeriod','ScholarshipCharge','PaymentPeriod','PaymentReview')`;
  if (transactional.length !== 6) throw Error("Importação bloqueada. Confira as tabelas com ensure-scholarship-engine.cjs.");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(data)) throw Error("Esperada uma lista de cadastros.");
  return db.$transaction((tx) => reconcile(tx, data, process.argv[3] === "--apply"), {
    timeout: 120000,
    isolationLevel: "Serializable",
  });
}
main()
  .catch((error) => {
    if (error.report) return error.report;
    console.error(error.message);
    process.exitCode = 1;
  })
  .then((report) => {
    if (report) console.log(JSON.stringify(report, null, 2));
  })
  .finally(() => db.$disconnect());
