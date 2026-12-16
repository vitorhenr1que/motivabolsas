import { prisma } from "../../../services/prisma";
import { filters, validPeriod } from "../../../lib/scholarship";

function date(value: string) {
  if (!value) return null;
  const result = new Date(value + "T00:00:00-03:00");
  if (isNaN(result.valueOf()) || result.toISOString().slice(0, 10) !== value)
    throw new Error("Data inválida");
  return result;
}

async function handle(request: Request, save: boolean) {
  const body = await request.json().catch(() => null);
  const secret = process.env.ADMIN_KEY ?? process.env.NEXT_PUBLIC_ADMIN_KEY;
  if (!secret || body?.secret_key !== secret)
    return Response.json({ error: "Chave inválida." }, { status: 403 });
  const where = { id: "global" };
  if (!save && !body.preview)
    return Response.json((await prisma.captureSettings.findUnique({ where })) ?? {});
  const { period, activePeriod: active, renewalPeriod: renewal, nextActive } = body;
  if (
    !validPeriod(period) ||
    [active, renewal, nextActive].some((p) => p && !validPeriod(p)) ||
    (renewal && (!active || renewal < active)) ||
    (active && period < active) ||
    (nextActive && (!active || nextActive <= active)) ||
    Boolean(nextActive) !== Boolean(body.activeStarts) ||
    (body.renewalStarts && !renewal)
  ) {
    return Response.json(
      { error: "Confira os semestres, a ordem e as datas de abertura e vigência." },
      { status: 400 },
    );
  }

  let dates;
  try {
    dates = { activeStarts: date(body.activeStarts), renewalStarts: date(body.renewalStarts) };
  } catch {
    return Response.json({ error: "Confira as datas." }, { status: 400 });
  }
  if (nextActive === renewal && dates.activeStarts && dates.renewalStarts && dates.activeStarts < dates.renewalStarts) {
    return Response.json({ error: "A próxima vigência começa antes da abertura da renovação. Confira o ano das datas." }, { status: 400 });
  }
  const target = renewal || active || period;
  const rules = filters({ active: active || target, capture: period, renewal }, target);
  const [confirmed, pending, review, open, unmatched, duplicate, uncertain] = await Promise.all([
    prisma.user.count({ where: rules.paid }),
    renewal ? prisma.user.count({ where: rules.pending }) : 0,
    prisma.user.count({ where: { scholarshipReview: true } }),
    prisma.scholarshipCharge.count({ where: { openKey: { not: null }, scholarship: { period: target } } }),
    prisma.paymentReview.count(),
    prisma.scholarshipCharge.count({ where: { duplicate: true } }),
    prisma.scholarshipCharge.count({ where: { codigoSolicitacao: null, openKey: { not: null } } }),
  ]);
  const preview = { target, confirmed, pending, review, open, unmatched, duplicate, uncertain };
  if (!save) return Response.json(preview);
  if (JSON.stringify(body.preview) !== JSON.stringify(preview)) {
    return Response.json({ error: "Os totais mudaram. Confira a prévia novamente." }, { status: 409 });
  }
  const data = {
    period,
    activePeriod: active || null,
    renewalPeriod: renewal || null,
    nextActive: nextActive || null,
    ...dates,
  };
  return Response.json(
    await prisma.captureSettings.upsert({ where, create: { ...where, ...data }, update: data }),
  );
}

export const POST = (request: Request) => handle(request, false);
export const PUT = (request: Request) => handle(request, true);
