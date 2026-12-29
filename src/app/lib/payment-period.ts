import { Prisma, type ScholarshipPeriod } from "@/generated/prisma";
import { prisma } from "../services/prisma";
import { studentStatus } from "./scholarship";

async function lockStudent(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM User WHERE id = ${id} FOR UPDATE`;
}

async function enrollment(tx: Prisma.TransactionClient, userId: string, period: string) {
  const earlier = await tx.scholarshipPeriod.findFirst({
    where: { userId, period: { lt: period }, confirmedAt: { not: null }, refundedAt: null },
  });
  return tx.scholarshipPeriod.upsert({
    where: { userId_period: { userId, period } },
    create: { userId, period, kind: earlier ? "RENEWAL" : "ADMISSION" },
    update: {},
  });
}

export async function reserveCharge(userId: string, period: string, due: string) {
  return prisma.$transaction(async (tx) => {
    await lockStudent(tx, userId);
    const state = await studentStatus(userId, tx);
    if (state.review || state.closed || state.currentPayment || state.target !== period) return null;
    const row = await enrollment(tx, userId, period);
    if (row.confirmedAt && !row.refundedAt) return null;
    const open = await tx.scholarshipCharge.findUnique({ where: { openKey: row.id } });
    if (open) return null;
    return tx.scholarshipCharge.create({
      data: { scholarshipId: row.id, openKey: row.id, due, resumeRefundAt: row.refundedAt },
    });
  }, { timeout: 30000, maxWait: 10000 });
}

async function confirm(
  tx: Prisma.TransactionClient,
  row: ScholarshipPeriod,
  source: string,
  operator?: string,
  reason?: string,
  resumeRefundAt?: Date | null,
) {
  const now = new Date();
  // Only a charge reserved for this exact cancellation can replace its receipt.
  if (resumeRefundAt && (!row.confirmedAt || row.refundedAt?.getTime() !== resumeRefundAt.getTime())) return null;
  const result = await tx.scholarshipPeriod.updateMany({
    where: { id: row.id, confirmedAt: resumeRefundAt ? row.confirmedAt : null, refundedAt: resumeRefundAt ?? null },
    data: {
      confirmedAt: now, source, operator: operator ?? null, reason: reason ?? null,
      refundedAt: null, refundOperator: null, refundReason: null,
    },
  });
  if (!result.count) return null;
  if (resumeRefundAt && row.confirmedAt) {
    await tx.scholarshipRefund.create({ data: {
      scholarshipId: row.id, confirmedAt: row.confirmedAt, source: row.source,
      operator: row.operator, reason: row.reason, refundedAt: resumeRefundAt,
      refundOperator: row.refundOperator, refundReason: row.refundReason, resumedAt: now,
    } });
  }
  // A late payment can be older than an admission already recorded.
  const first = await tx.scholarshipPeriod.findFirstOrThrow({
    where: { userId: row.userId, confirmedAt: { not: null }, refundedAt: null },
    orderBy: { period: "asc" },
  });
  await tx.scholarshipPeriod.updateMany({
    where: { userId: row.userId, confirmedAt: { not: null }, refundedAt: null, period: { gt: first.period } },
    data: { kind: "RENEWAL" },
  });
  await tx.user.updateMany({ where: { id: row.userId, renovacao: null }, data: { renovacao: 0 } });
  const state = await studentStatus(row.userId, tx);
  const user = await tx.user.update({
    where: { id: row.userId },
    data: {
      currentPayment: !state.activePeriod || row.period === state.activePeriod ? true : undefined,
      firstPayment: true,
      renovacao: { increment: 1 },
    },
    select: {
      id: true,
      phone: true,
      name: true,
      course: true,
      instituition: true,
      cpf: true,
      discount: true,
      renovacao: true,
      createdAt: true,
      addresses: { select: { city: true } },
    },
  });
  return { ...user, period: row.period, renovacao: state.activePeriod ? state.renovacao : user.renovacao };
}

export function manualPayment(id: string, period: string, operator: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    await lockStudent(tx, id);
    const state = await studentStatus(id, tx);
    if (!state.activePeriod || state.review || state.closed || state.refunded || state.currentPayment || state.target !== period) return null;
    const row = await enrollment(tx, id, period);
    const result = await confirm(tx, row, "MANUAL", operator, reason);
    if (!result) return null;
    // Close the local pending item. Only Inter can attest to receipt of the boleto.
    await tx.scholarshipCharge.updateMany({
      where: { scholarshipId: row.id, openKey: { not: null }, paidAt: null },
      data: { openKey: null },
    });
    return result;
  }, { timeout: 30000, maxWait: 10000 });
}

export async function registerInterPayment(codigoSolicitacao: string, cpf: string) {
  if (!codigoSolicitacao || !cpf) throw new Error("Dados do pagamento incompletos.");
  return prisma.$transaction(
    async (tx) => {
      const charge = await tx.scholarshipCharge.findUnique({
        where: { codigoSolicitacao },
        include: { scholarship: { include: { user: { select: { cpf: true } } } } },
      });
      if (charge?.paidAt) return null;
      if (!charge || charge.scholarship.user.cpf.replace(/\D/g, "") !== cpf.replace(/\D/g, "")) {
        if (!(await tx.paymentPeriod.findUnique({ where: { codigoSolicitacao } }))) {
          // A receipt without a semester must not prompt the same student to pay again.
          const digits = cpf.replace(/\D/g, "");
          if (digits.length === 11) {
            const formatted = digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
            await tx.user.updateMany({
              where: { cpf: { in: [digits, formatted] } },
              data: { scholarshipReview: true },
            });
          }
          await tx.paymentReview.upsert({
            where: { codigoSolicitacao },
            create: { codigoSolicitacao, cpf },
            update: {},
          });
        }
        return null;
      }
      const row = charge.scholarship;
      await lockStudent(tx, row.userId);
      const claimed = await tx.scholarshipCharge.updateMany({
        where: { id: charge.id, paidAt: null },
        data: { paidAt: new Date(), openKey: null },
      });
      if (!claimed.count) return null;
      await tx.paymentPeriod.create({ data: { codigoSolicitacao, period: row.period } });
      const user = await confirm(tx, row, "INTER", undefined, undefined, charge.resumeRefundAt);
      if (!user) await tx.scholarshipCharge.update({ where: { id: charge.id }, data: { duplicate: true } });
      await tx.paymentReview.deleteMany({ where: { codigoSolicitacao } });
      return user;
    },
    // Multiple sequential queries over a remote MySQL connection can exceed 5s.
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 30000, maxWait: 10000 },
  );
}

export function manualRefund(id: string, period: string, operator: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    await lockStudent(tx, id);
    const student = await tx.user.findUnique({ where: { id }, select: { scholarshipReview: true } });
    if (!student || student.scholarshipReview) return false;
    const state = await studentStatus(id, tx);
    if (!state.activePeriod || period < state.activePeriod) return false;

    // Keep the receipt and original confirmation so a replay cannot reopen this period.
    const result = await tx.scholarshipPeriod.updateMany({
      where: { userId: id, period, confirmedAt: { not: null }, refundedAt: null },
      data: { refundedAt: new Date(), refundOperator: operator, refundReason: reason },
    });
    if (!result.count) return false;
    await tx.user.update({
      where: { id },
      data: {
        discount: null,
        currentPayment: period === state.activePeriod ? false : undefined,
        renovacao: await tx.scholarshipPeriod.count({
          where: { userId: id, confirmedAt: { not: null }, refundedAt: null },
        }),
      },
    });
    return true;
  }, { timeout: 30000, maxWait: 10000 });
}
