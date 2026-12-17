const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("../src/generated/prisma");
const axios = require("axios"),
  env = process.env;
async function connect() {
  if (!env.INTER_ACCOUNT) throw Error("Conta ausente");
  const httpsAgent = new (require("https").Agent)({
    cert: Buffer.from(env.SSL_CERT_BASE64, "base64"),
    key: Buffer.from(env.SSL_KEY_BASE64, "base64"),
  });
  const { data } = await axios.post(
    env.NEXT_PUBLIC_INTER_AUTH_URL,
    new URLSearchParams({
      client_id: env.INTER_CLIENT_ID,
      client_secret: env.INTER_CLIENT_SECRET,
      grant_type: "client_credentials",
      scope: "boleto-cobranca.read",
    }),
    { httpsAgent, timeout: 20000 },
  );
  return async (params) =>
    (
      await axios.get(
        "https://cdpj.partners.bancointer.com.br/cobranca/v3/cobrancas",
        {
          httpsAgent,
          params,
          headers: {
            Authorization: "Bearer " + data.access_token,
            "x-conta-corrente": env.INTER_ACCOUNT,
          },
          timeout: 30000,
        },
      )
    ).data;
}
const day = (d) => new Date(d).toISOString().slice(0, 10);
const DAY = 86400000;
async function history(
  get,
  start = Date.parse("2024-12-01"),
  end = Date.parse(day(Date.now())) + 10 * DAY,
) {
  const rows = new Map();
  async function range(a, b) {
    const d = await get({
      dataInicial: day(a),
      dataFinal: day(b),
      "paginacao.itensPorPagina": 100,
      "paginacao.paginaAtual": 0,
    });
    if (d.totalPaginas > 1) {
      if (a === b) throw Error("Mais de uma página em um dia");
      const mid = a + Math.floor((b - a) / DAY / 2) * DAY;
      await range(a, mid);
      await range(mid + DAY, b);
      return;
    }
    if (d.cobrancas.length !== d.totalElementos)
      throw Error("Histórico incompleto");
    for (const { cobranca: r } of d.cobrancas) {
      if (
        !r.codigoSolicitacao ||
        rows.has(r.codigoSolicitacao) ||
        r.dataVencimento < day(a) ||
        r.dataVencimento > day(b)
      )
        throw Error("Intervalos inconsistentes");
      rows.set(r.codigoSolicitacao, r);
    }
  }
  for (let a = start; a <= end; a += 90 * DAY)
    await range(a, Math.min(a + 89 * DAY, end));
  return [...rows.values()];
}
const digits = (v) => String(v).replace(/\D/g, "");
const normalizeName = (name) =>
  (name || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
// Calendário de emissão dos boletos legados do Motiva Bolsas.
function calendar(date) {
  const year = Number(date.slice(0, 4)),
    month = Number(date.slice(5, 7));
  if (month >= 9) return year + 1 + ".1";
  return year + (month <= 3 ? ".1" : ".2");
}
function plan(user, rows, lookup, known) {
  const cpf = digits(user.cpf);
  if (cpf.length !== 11 || known.blocked.has(cpf)) return "cpfOuPendencia";
  const own = rows.filter(
    (r) => digits(r.pagador?.cpfCnpj) === cpf || digits(r.seuNumero) === cpf,
  );
  if (
    own.some((r) => !["EXPIRADO", "CANCELADO", "RECEBIDO"].includes(r.situacao))
  )
    return "situacaoPendente";
  const paid = own
    .filter((r) => r.situacao === "RECEBIDO")
    .sort((a, b) => a.dataEmissao.localeCompare(b.dataEmissao));
  if (!paid.length) return "semRecebimento";
  const periods = new Set(),
    additions = [];
  for (const [i, r] of paid.entries()) {
    const code = r.codigoSolicitacao;
    const legacyReference =
      r.dataEmissao < "2025-03-01" &&
      /^(?:\d{5}|\d{15})$/.test(r.seuNumero) &&
      normalizeName(user.name) &&
      normalizeName(user.name) === normalizeName(r.pagador?.nome);
    if (
      digits(r.pagador?.cpfCnpj) !== cpf ||
      (digits(r.seuNumero) !== cpf && !legacyReference)
    )
      return "cpfDivergente";
    if (r.dataEmissao >= "2026-12-17") return "foraDaMigracao";
    if (
      !(
        Number(r.valorNominal) > 0 &&
        Number(r.valorTotalRecebido) >= Number(r.valorNominal)
      )
    )
      return "valorDivergente";
    if (
      ![r.dataEmissao, r.dataVencimento, r.dataSituacao].every(
        (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && day(d) === d,
      ) ||
      r.dataSituacao < r.dataEmissao
    )
      return "dataInvalida";
    const period = lookup(r.dataEmissao, i, user);
    if (
      user.contracts.some(
        (c) =>
          c.signedAt &&
          c.period !== period &&
          day(c.signedAt.getTime() - 10800000) <= r.dataEmissao &&
          day(c.signedAt.getTime() - 10800000 + 7 * DAY) >= r.dataEmissao,
      )
    )
      return "contratoDivergente";
    if (periods.has(period)) return "duplicado";
    periods.add(period);
    const kind = i ? "RENEWAL" : "ADMISSION";
    const old = known.charges.get(code);
    if (old) {
      if (
        old.userId !== user.id ||
        old.period !== period ||
        old.kind !== kind ||
        !old.confirmedAt ||
        known.payments.get(code) !== period
      )
        return "vinculoDivergente";
      continue;
    }
    if (
      known.payments.has(code) ||
      user.scholarships.some((s) => s.period === period)
    )
      return "vinculoDivergente";
    additions.push({
      period,
      kind,
      code,
      due: r.dataVencimento,
      issued: r.dataEmissao,
      paidAt: new Date(r.dataSituacao + "T00:00:00-03:00"),
    });
  }
  if (
    user.scholarships.some(
      (s) =>
        s.charges.length !== 1 ||
        s.charges.some(
          (c) =>
            !c.paidAt ||
            c.duplicate ||
            c.openKey ||
            !paid.some((r) => r.codigoSolicitacao === c.codigoSolicitacao),
        ),
    )
  )
    return "vinculoDivergente";
  if (!additions.length) return "semNovoVinculo";
  return additions;
}
async function reconcile(tx, rows, lookup, apply) {
  const engines =
    await tx.$queryRaw`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_NAME IN ('User','ScholarshipPeriod','ScholarshipCharge','PaymentPeriod','PaymentReview','Contract')`;
  if (engines.length !== 6) throw Error("Tabelas sem suporte transacional");
  const users = await tx.user.findMany({
    select: {
      id: true,
      cpf: true,
      scholarshipReview: true,
      name: true,
      contracts: {
        where: { status: "SIGNED" },
        select: { period: true, signedAt: true },
      },
      scholarships: { include: { charges: true } },
    },
  });
  const known = {
    blocked: new Set(
      (await tx.paymentReview.findMany()).map((p) => digits(p.cpf)),
    ),
    payments: new Map(
      (await tx.paymentPeriod.findMany()).map((p) => [
        p.codigoSolicitacao,
        p.period,
      ]),
    ),
    charges: new Map(),
  };
  const seen = new Set();
  for (const u of users) {
    const cpf = digits(u.cpf);
    if (seen.has(cpf)) known.blocked.add(cpf);
    seen.add(cpf);
    for (const s of u.scholarships)
      for (const c of s.charges) known.charges.set(c.codigoSolicitacao, s);
  }
  const ids = [],
    scholarships = [],
    charges = [],
    payments = [],
    remaining = {},
    totals = {};
  for (const u of users.filter((u) => u.scholarshipReview)) {
    const result = plan(u, rows, lookup, known);
    if (typeof result === "string") {
      remaining[result] = (remaining[result] || 0) + 1;
      continue;
    }
    ids.push(u.id);
    for (const p of result) {
      const id = randomUUID();
      scholarships.push({
        id,
        userId: u.id,
        period: p.period,
        kind: p.kind,
        confirmedAt: p.paidAt,
        source: "IMPORT",
        operator: "inter-emissao",
        reason:
          "Inter RECEBIDO " +
          p.code +
          " emitido em " +
          p.issued +
          " conforme calendário de emissão",
      });
      charges.push({
        codigoSolicitacao: p.code,
        scholarshipId: id,
        due: p.due,
        paidAt: p.paidAt,
      });
      payments.push({ codigoSolicitacao: p.code, period: p.period });
      totals[p.period] = (totals[p.period] || 0) + 1;
    }
  }
  if (apply && ids.length) {
    await tx.scholarshipPeriod.createMany({ data: scholarships });
    await tx.scholarshipCharge.createMany({ data: charges });
    await tx.paymentPeriod.createMany({ data: payments });
    const changed = await tx.user.updateMany({
      where: { id: { in: ids }, scholarshipReview: true },
      data: { scholarshipReview: false },
    });
    if (changed.count !== ids.length)
      throw Error("Cadastros alterados durante a importação");
  }
  return {
    apply,
    consultadas: rows.length,
    cadastros: ids.length,
    pagamentos: payments.length,
    totals,
    remaining,
  };
}
module.exports = { plan, calendar, history };
if (require.main === module) {
  const db = new PrismaClient();
  (async () => {
    const lookup = calendar;
    const rows = await history(await connect());
    console.log(
      await db.$transaction(
        (tx) => reconcile(tx, rows, lookup, process.argv[2] === "--apply"),
        { isolationLevel: "Serializable", timeout: 60000 },
      ),
    );
  })()
    .catch((e) => {
      console.error(e.code || e.message, e.response?.status || "");
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
