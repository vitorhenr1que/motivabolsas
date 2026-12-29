import type { CaptureSettings, Prisma } from "@/generated/prisma";
import { prisma } from "../services/prisma";
import { calcularSemestre } from "../scripts/calcularSemestre";

export const validPeriod = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}\.[12]$/.test(value);

export function calendar(settings: CaptureSettings | null, now = new Date()) {
  const capture = settings?.period ?? calcularSemestre(now);
  const active =
    settings?.activeStarts && settings.activeStarts <= now ? settings.nextActive : settings?.activePeriod;
  const renewal = settings?.renewalStarts && settings.renewalStarts > now ? null : settings?.renewalPeriod;
  return {
    capture: active && capture < active ? active : capture,
    active,
    renewal: renewal && active && renewal >= active ? renewal : null,
  };
}

export async function currentCalendar(db: Prisma.TransactionClient = prisma) {
  return calendar(await db.captureSettings.findUnique({ where: { id: "global" } }));
}

type Calendar = ReturnType<typeof calendar>;
type Row = { refundedAt?: Date | null; period: string; kind: "ADMISSION" | "RENEWAL" };
type Student = { id: string; currentPayment: boolean; scholarshipReview: boolean; scholarships: Row[] };
export const studentFields = {
  id: true,
  currentPayment: true,
  scholarshipReview: true,
  scholarships: { where: { confirmedAt: { not: null } }, select: { period: true, kind: true, refundedAt: true } },
} as const;

export function status(student: Student, c: Calendar) {
  const history = student.scholarships.filter(row => !row.refundedAt);
  const latest = history.reduce((last, row) => (row.period > last ? row.period : last), "");
  const review = Boolean(c.active && student.scholarshipReview);
  // Retomar primeiro o semestre vigente, mesmo durante uma campanha de renovação.
  const resume = c.active && student.scholarships
    .filter(row => row.refundedAt && row.period >= c.active!)
    .map(row => row.period).sort()[0];
  const target = resume || (!c.active || !latest ? c.capture : c.renewal && c.renewal > latest ? c.renewal : latest);
  const paid = history.some((row) => row.period === target);
  const activePaid =
    !c.active || review ? student.currentPayment : history.some((row) => row.period === c.active);
  const refunded = student.scholarships.some(row => row.period === target && row.refundedAt);
  const closed = !refunded && Boolean(c.active && latest && !c.renewal && latest < c.active);
  return {
    target,
    activePeriod: c.active,
    activePaid,
    review,
    closed,
    refunded,
    currentPayment: !c.active || review ? student.currentPayment : paid && !closed,
    renewal: Boolean(latest && latest < target),
    renovacao: history.filter((row) => row.kind === "RENEWAL").length,
    admission: history.find((row) => row.kind === "ADMISSION")?.period,
  };
}

export async function studentStatus(id: string, db: Prisma.TransactionClient = prisma) {
  const [student, settings] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id }, select: studentFields }),
    currentCalendar(db),
  ]);
  return status(student, settings);
}

export async function present<T extends { id: string }>(users: T[], period?: string) {
  const c = await currentCalendar();
  if (!c.active || !users.length) return users;
  const selected = validPeriod(period) ? period : c.active;
  const rows = await prisma.user.findMany({
    where: { id: { in: users.map((u) => u.id) } },
    select: {
      ...studentFields,
      contracts: { where: { status: "SIGNED" }, take: 1, select: { id: true } },
      _count: { select: { contracts: { where: { period: selected } } } },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return users.map((user) => {
    const row = byId.get(user.id);
    if (!row) throw new Error("Cadastro não encontrado");
    const state = status(row, c);

    return {
      ...user,
      ...state,
      period: selected,
      periodRefunded: row.scholarships.some(s => s.period === selected && s.refundedAt),
      targetPaid: state.currentPayment,
      firstPayment: row.contracts.length > 0,
      _count: row._count,
      currentPayment:
        state.review && selected === c.active
          ? row.currentPayment
          : row.scholarships.some((s) => !s.refundedAt && s.period === selected),
    };
  });
}

export function filters(c: Calendar, period?: string) {
  const legacy = {
    paid: { currentPayment: true },
    admission: { currentPayment: true, renovacao: 1 },
    renewed: { currentPayment: true, renovacao: { gt: 1 } },
    pending: { currentPayment: false, renovacao: { gte: 1 } },
    newPending: { currentPayment: false },
  };
  if (!c.active) return legacy;
  const p = validPeriod(period) ? period : c.active;
  const renewal = validPeriod(period) ? period : c.renewal;
  const confirmed = { refundedAt: null, confirmedAt: { not: null } };
  const match = (period: string, kind?: Row["kind"]): Prisma.UserWhereInput => ({
    scholarships: { some: { ...confirmed, period, kind } },
  });
  return {
    paid: match(p),
    admission: match(p, "ADMISSION"),
    renewed: match(p, "RENEWAL"),
    pending: renewal
      ? {
          scholarshipReview: false,
          scholarships: {
            some: { ...confirmed, period: { lt: renewal } },
            none: { confirmedAt: { not: null }, period: { gte: renewal } },
          },
        }
      : { id: { in: [] } },
    newPending: { scholarshipReview: false, scholarships: { none: { confirmedAt: { not: null } } } },
  };
}
