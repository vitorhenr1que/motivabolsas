const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const client = require("../src/generated/prisma");
const db = new client.PrismaClient({
  datasourceUrl: process.env.SCHOLARSHIP_TEST_URL || "mysql://localhost:1/motiva_test",
});
const modules = {
  "@/generated/prisma": client,
  "../services/prisma": { prisma: db },
  "../../../services/prisma": { prisma: db },
};
function load(file, dependencies = modules, env = process.env) {
  const js = ts.transpileModule(fs.readFileSync("src/app/" + file + ".ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const result = {};
  new Function("exports", "require", "process", js)(result, (name) => {
    if (!(name in dependencies)) throw Error(name);
    return dependencies[name];
  }, { env });
  return result;
}
modules["../scripts/calcularSemestre"] = load("scripts/calcularSemestre");
const rules = (modules["./scholarship"] = modules["../../../lib/scholarship"] = load("lib/scholarship"));
const payments = load("lib/payment-period");
const admin = load("api/admin/capture-period/route");
const settings = { period: "2027.1", activePeriod: "2026.2", renewalPeriod: "2027.1" };
test("separa vigência, abertura e captação e preserva alunos em revisão", () => {
  const scheduled = {
    ...settings,
    nextActive: "2027.1",
    activeStarts: new Date("2027-02-01"),
    renewalStarts: new Date("2027-01-01"),
  };
  const before = rules.calendar(scheduled, new Date("2026-12-16"));
  const during = rules.calendar(scheduled, new Date("2027-01-02"));
  assert.equal(before.renewal, null);
  assert.equal(during.active, "2026.2");
  assert.equal(rules.calendar(scheduled, new Date("2027-02-02")).active, "2027.1");
  const student = { currentPayment: true, scholarshipReview: true, scholarships: [] };
  assert.equal(rules.status(student, during).review, true);
  assert.equal(rules.status(student, during).currentPayment, true);
  student.scholarshipReview = false;
  student.scholarships.push({ period: "2026.2", kind: "ADMISSION" });
  assert.equal(rules.status(student, during).activePaid, true);
  assert.equal(rules.status(student, during).currentPayment, false);
  assert.equal(rules.status(student, before).currentPayment, true);
});

test("baixa manual encerra a pendência sem simular recebimento do Inter", async () => {
  const row = { id: "s", userId: "3", period: "2027.2", confirmedAt: null };
  const charge = { scholarshipId: row.id, openKey: row.id, paidAt: null, codigoSolicitacao: "abc" };
  let increments = 0;
  const tx = {
    $queryRaw: async () => [],
    scholarshipPeriod: {
      findFirst: async () => null,
      upsert: async () => row,
      findFirstOrThrow: async () => row,
      updateMany: async ({ where, data }) => {
        if (where.id !== row.id || row.confirmedAt) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    user: { updateMany: async () => {}, update: async () => ({ renovacao: ++increments }) },
    scholarshipCharge: {
      updateMany: async ({ where, data }) => {
        if (where.scholarshipId) assert.equal(where.scholarshipId, row.id);
        Object.assign(charge, data);
        return { count: 1 };
      },
      findUnique: async () => ({ ...charge, scholarship: { ...row, user: { cpf: "33333333333" } } }),
      update: async ({ data }) => Object.assign(charge, data),
    },
    paymentPeriod: { create: async () => {} },
    paymentReview: { deleteMany: async () => {} },
  };
  const service = load("lib/payment-period", {
    ...modules,
    "../services/prisma": { prisma: { $transaction: fn => fn(tx) } },
    "./scholarship": { studentStatus: async () => ({
      activePeriod: row.period, target: row.period, currentPayment: !!row.confirmedAt,
    }) },
  });
  const pay = () => service.manualPayment("3", row.period, "Ana", "Comprovante 42");
  assert.ok(await pay());
  assert.equal(charge.openKey, null);
  assert.equal(charge.paidAt, null);
  assert.equal(await pay(), null);
  assert.equal(await service.registerInterPayment("abc", "33333333333"), null);
  assert.ok(charge.paidAt);
  assert.equal(increments, 1);
  assert.equal(row.source, "MANUAL");
  assert.equal(row.operator, "Ana");
  assert.equal(row.reason, "Comprovante 42");
});

test(
  "MySQL isolado — virada, importação, concorrência e pagamento atrasado",
  { skip: !process.env.SCHOLARSHIP_TEST_URL },
  async (t) => {
    const url = new URL(process.env.SCHOLARSHIP_TEST_URL);
    assert.equal(url.hostname, "localhost");
    assert.equal(url.pathname, "/motiva_test");
    process.env.DATABASE_URL = url.href;
    process.env.ADMIN_KEY = "fake";
    const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "motiva-test-"));
    t.after(async () => {
      await db.$disconnect();
      fs.rmSync(tmp, { recursive: true });
    });
    for (const model of ["user", "captureSettings", "paymentPeriod", "paymentReview"]) {
      assert.equal(await db[model].count(), 0, "Use uma base isolada vazia");
    }
    await db.captureSettings.create({ data: settings });

    for (const id of ["1", "2", "3", "4"])
      await db.user.create({
        data: {
          id,
          name: "Teste",
          email: id + "@example.org",
          cpf: id.repeat(11),
          customerId: id,
          phone: "",
          password: "",
          currentPayment: id === "1",
          scholarshipReview: id === "1",
        },
      });
    const file = path.join(tmp, "import.json");
    fs.writeFileSync(
      file,
      JSON.stringify([
        {
          userId: "1",
          cpf: "1".repeat(11),
          operator: "Teste",
          evidence: "Contrato",
          periods: [{ period: "2027.1", kind: "ADMISSION", confirmedAt: "2026-12-10" }],
        },
      ]),
    );
    const run = (...args) =>
      JSON.parse(execFileSync(process.execPath, ["scripts/reconcile-scholarships.cjs", file, ...args]));
    assert.equal(run().confirmed["2027.1"], 1);
    assert.equal(await db.scholarshipPeriod.count(), 0);
    run("--apply");
    run("--apply");
    assert.equal(await db.scholarshipPeriod.count(), 1);
    assert.equal(await payments.reserveCharge("1", "2027.1", "2026-12-25"), null);
    for (const userId of ["2", "3"])
      await db.scholarshipPeriod.create({
        data: {
          userId,
          period: userId === "2" ? "2026.2" : "2025.1",
          kind: "ADMISSION",
          confirmedAt: new Date(),
        },
      });
    const request = (body) =>
      new Request("https://example.org", {
        method: "POST",
        body: JSON.stringify({ ...settings, secret_key: "fake", ...body }),
      });
    await t.test("assinatura única libera a renovação sem alterar o semestre da cobrança", async () => {
      let userId = "3";
      const auth = { getSessionUser: async () => ({ userId }) };
      process.env.INTER_ACCOUNT = "test";
      Object.assign(modules, {
        "next/server": { NextResponse: Response },
        "@/app/lib/signed-contract": load("lib/signed-contract"),
        "@/app/lib/scholarship": rules,
        "@/app/lib/payment-period": payments,
        "@/app/services/prisma": { prisma: db },
        "@/app/lib/auth": auth,
        "../../../lib/auth": auth,
        "../../../lib/interMtls": { createInterHttpsAgent: () => ({}) },
        "@/app/config/study-fee": { toStudyFeeAmount: () => 97 },
        "../../../services/googleApisAuth": {},
        "../../../lib/contract-signing": {},
        axios: { default: { post: async () => ({ data: { codigoSolicitacao: "test-renewal" } }) } },
      });
      const status = load("api/contracts/status/route");
      const generate = load("api/contracts/generate/route");
      const boleto = load("api/boletos/create/route");
      const issue = () => boleto.POST(request({ secret_key: undefined, interToken: "fake", cpf: userId.repeat(11), cep: "00000000" }));
      const signed = await db.contract.create({
        data: { userId, title: "Contrato", pdfUrl: "google-pdf:test", status: "SIGNED", period: "2026.2" },
      });
      for (const period of ["2026.2", null]) {
        await db.contract.update({ where: { id: signed.id }, data: { period } });
        assert.equal((await (await status.GET()).json()).isSigned, true);
        assert.equal((await (await generate.POST(request({}))).json()).contractId, signed.id);
        const [student] = await rules.present([{ id: userId }], "2027.1");
        assert.equal(student.firstPayment, true);
        assert.equal(student.currentPayment, false);
        assert.equal((await (await issue()).json()).period, "2027.1");
        await db.scholarshipCharge.delete({ where: { codigoSolicitacao: "test-renewal" } });
      }
      assert.equal(await db.contract.count({ where: { userId } }), 1);
      userId = "4";
      assert.equal((await (await status.GET()).json()).isSigned, false);
      assert.equal((await issue()).status, 409);
      await db.contract.delete({ where: { id: signed.id } });
    });
    const preview = await (await admin.POST(request({ preview: true }))).json();
    assert.equal(preview.pending, 2);
    assert.equal(preview.confirmed, 1);
    assert.equal((await admin.PUT(request({ preview }))).status, 200);
    const reserve = () => payments.reserveCharge("2", "2027.1", "2026-12-30");
    const attempts = (await Promise.all([reserve(), reserve()])).filter(Boolean);
    assert.equal(attempts.length, 1);
    const attempt = attempts[0];
    await db.scholarshipCharge.update({ where: { id: attempt.id }, data: { codigoSolicitacao: "old" } });
    await db.captureSettings.update({
      where: { id: "global" },
      data: { period: "2027.2", renewalPeriod: "2027.2", activePeriod: "2027.1" },
    });
    const pay = (code) => payments.registerInterPayment(code, "2".repeat(11));
    assert.equal((await Promise.all([pay("old"), pay("old")])).filter(Boolean).length, 1);
    assert.equal(
      (await db.paymentPeriod.findUnique({ where: { codigoSolicitacao: "old" } })).period,
      "2027.1",
    );
    await db.scholarshipCharge.create({
      data: { scholarshipId: attempt.scholarshipId, codigoSolicitacao: "dup", due: attempt.due },
    });
    assert.equal(await pay("dup"), null);
    assert.equal(await db.scholarshipCharge.count({ where: { duplicate: true } }), 1);
    assert.equal((await rules.studentStatus("2")).renovacao, 1);
    assert.equal((await rules.studentStatus("2")).activePaid, true);
    assert.equal((await rules.studentStatus("2")).target, "2027.2");
    assert.equal(await pay("unknown"), null);
    assert.equal(await db.paymentReview.count(), 1);
    assert.equal((await rules.studentStatus("2")).review, true);
    assert.equal(await payments.manualPayment("3", "2026.2", "Teste", "Teste"), null);
    const open = await payments.reserveCharge("3", "2027.2", "2027-07-01");
    await db.scholarshipCharge.update({ where: { id: open.id }, data: { codigoSolicitacao: "manual" } });
    assert.ok(await payments.manualPayment("3", "2027.2", "Teste", "Teste"));
    const closed = await db.scholarshipCharge.findUniqueOrThrow({ where: { id: open.id } });
    assert.equal(closed.openKey, null);
    assert.equal(closed.paidAt, null);
    assert.equal(await payments.registerInterPayment("manual", "3".repeat(11)), null);
    const manual = await db.scholarshipPeriod.findUniqueOrThrow({ where: { id: open.scholarshipId } });
    assert.equal(manual.source, "MANUAL");
    assert.equal(manual.reason, "Teste");
    assert.equal(await payments.manualPayment("3", "2027.2", "Teste", "Teste"), null);
    assert.equal((await rules.studentStatus("4")).renewal, false);
    const historical = await rules.present([{ id: "2" }], "2026.2");
    assert.equal(historical[0].currentPayment, true);
    assert.equal(historical[0].review, true);
    assert.equal((await admin.PUT(request({ preview }))).status, 409);
    const rollback = await payments.reserveCharge("4", "2027.2", "2027-07-01");
    await db.scholarshipCharge.update({ where: { id: rollback.id }, data: { codigoSolicitacao: "retry" } });
    await db.paymentPeriod.create({ data: { codigoSolicitacao: "retry", period: "2027.2" } });
    await assert.rejects(payments.registerInterPayment("retry", "4".repeat(11)));
    assert.equal((await db.scholarshipCharge.findUnique({ where: { id: rollback.id } })).paidAt, null);
    await db.paymentPeriod.delete({ where: { codigoSolicitacao: "retry" } });
    assert.ok(await payments.registerInterPayment("retry", "4".repeat(11)));
    assert.equal((await rules.studentStatus("4")).renovacao, 0);
    const userId = { in: ["1", "2", "3", "4"] };
    await db.scholarshipCharge.deleteMany({ where: { scholarship: { userId } } });
    await db.scholarshipPeriod.deleteMany({ where: { userId } });
    await db.paymentPeriod.deleteMany({ where: { codigoSolicitacao: { in: ["old", "dup", "retry"] } } });
    await db.paymentReview.deleteMany({ where: { codigoSolicitacao: "unknown" } });
    await db.captureSettings.delete({ where: { id: "global" } });
    await db.user.deleteMany({ where: { id: userId, email: { endsWith: "@example.org" } } });
  },
);

test("campanha e baixa manual usam a chave do painel e recusam acesso sem chave válida", async () => {
  const env = { NEXT_PUBLIC_ADMIN_KEY: "configured" };
  const count = async () => 0;
  const dependencies = {
    "../../../services/prisma": { prisma: {
      user: { count }, scholarshipCharge: { count }, paymentReview: { count },
      captureSettings: { upsert: async ({ update }) => update },
    } },
    "../../../lib/scholarship": rules,
    "@/app/lib/scholarship": rules,
    "@/app/lib/payment-period": { manualPayment: async (id) => ({ id }) },
  };
  const campaign = load("api/admin/capture-period/route", dependencies, env);
  const payment = load("api/update-payment/route", dependencies, env);
  const request = (secret_key, preview = true) => new Request("https://example.org", {
    method: "PUT",
    body: JSON.stringify({ ...settings, id: "student", operator: "Teste", reason: "Teste", secret_key, preview }),
  });
  const preview = await (await campaign.POST(request("configured"))).json();
  for (const route of [campaign, payment]) {
    assert.equal((await route.PUT(request("configured", preview))).status, 200);
    assert.equal((await route.PUT(request("wrong", preview))).status, 403);
    env.ADMIN_KEY = "private";
    assert.equal((await route.PUT(request("configured", preview))).status, 403);
    assert.equal((await route.PUT(request("private", preview))).status, 200);
    delete env.ADMIN_KEY;
    delete env.NEXT_PUBLIC_ADMIN_KEY;
    assert.equal((await route.PUT(request(undefined, preview))).status, 403);
    env.NEXT_PUBLIC_ADMIN_KEY = "configured";
  }
});
