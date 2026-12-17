const test = require("node:test");
const assert = require("node:assert/strict");
const { plan, calendar, history } = require("../scripts/reconcile-inter.cjs");
const user = {
  id: "a",
  cpf: "000.000.000-00",
  scholarships: [],
  contracts: [],
};
const lookup = calendar;
test("cortes de emissão de março, abril, agosto e setembro", () => {
  assert.deepEqual(
    ["2025-03-31", "2025-04-01", "2025-08-31", "2025-09-01", "2026-01-01"].map(
      calendar,
    ),
    ["2025.1", "2025.2", "2025.2", "2026.1", "2026.1"],
  );
});
const known = { payments: new Map(), charges: new Map(), blocked: new Set() };
const r = {
  situacao: "RECEBIDO",
  codigoSolicitacao: "x",
  pagador: { cpfCnpj: "00000000000" },
  seuNumero: user.cpf,
  valorNominal: 100,
  valorTotalRecebido: 100,
  dataEmissao: "2025-03-31",
  dataVencimento: "2025-07-05",
  dataSituacao: "2025-07-02",
};
const next = { ...r, dataEmissao: "2025-07-01", codigoSolicitacao: "y" };
test("usa emissão e ordena pagamentos antes de classificar", () =>
  assert.deepEqual(
    plan(user, [next, r], lookup, known).map((p) => [p.period, p.kind]),
    [
      ["2025.1", "ADMISSION"],
      ["2025.2", "RENEWAL"],
    ],
  ));
test("não libera conflitos nem históricos incompletos", () => {
  for (const rows of [
    [],
    [r, r],
    [{ ...r, seuNumero: "outro" }],
    [{ ...r, valorTotalRecebido: 1 }],
    [{ ...r, dataEmissao: "2025-02-30" }],
    [r, { ...next, situacao: "A_RECEBER" }],
  ])
    assert.equal(typeof plan(user, rows, lookup, known), "string");
  assert.equal(
    plan(user, [r], lookup, { ...known, payments: new Map([["x", "2025.2"]]) }),
    "vinculoDivergente",
  );
});
test("preserva pagamento já importado", () => {
  const s = {
    userId: "a",
    confirmedAt: new Date(),
    period: "2025.1",
    kind: "ADMISSION",
    charges: [{ codigoSolicitacao: "x", paidAt: new Date() }],
  };
  const data = {
    ...known,
    payments: new Map([["x", "2025.1"]]),
    charges: new Map([["x", s]]),
  };
  assert.deepEqual(
    plan({ ...user, scholarships: [s] }, [r, next], lookup, data).map(
      (p) => p.code,
    ),
    ["y"],
  );
});
test("divide intervalos paginados sem perder dias", async () => {
  const rows = await history(
    async ({ dataInicial: a, dataFinal: b }) =>
      a !== b
        ? { totalPaginas: 2 }
        : {
            totalPaginas: 1,
            totalElementos: 1,
            cobrancas: [
              { cobranca: { codigoSolicitacao: a, dataVencimento: a } },
            ],
          },
    Date.parse("2025-01-01"),
    Date.parse("2025-01-04"),
  );
  assert.equal(rows.length, 4);
});

test("referência antiga exige nome e CPF do pagador", () => {
  const old = {
    ...r,
    dataEmissao: "2025-01-20",
    seuNumero: "12345",
    pagador: { ...r.pagador, nome: "JOAO" },
  };
  const student = { ...user, name: "João" };
  assert.equal(plan(student, [old], lookup, known)[0].period, "2025.1");
  assert.equal(
    plan({ ...student, name: "José" }, [old], lookup, known),
    "cpfDivergente",
  );
  assert.equal(
    plan(
      student,
      [{ ...old, pagador: { nome: "João", cpfCnpj: "123" } }],
      lookup,
      known,
    ),
    "semRecebimento",
  );
});
test("preserva revisão se o contrato recém-assinado contradiz a emissão", () => {
  const contracts = [
    { period: "2025.2", signedAt: new Date("2025-03-30T14:00:00Z") },
  ];
  assert.equal(
    plan({ ...user, contracts }, [r], lookup, known),
    "contratoDivergente",
  );
});
