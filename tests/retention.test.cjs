const test = require("node:test");
const assert = require("node:assert/strict");
const {
  previousPeriod,
  brazilPhone,
  classify,
} = require("../src/app/usuarios/retention.ts");

test("semestre imediatamente anterior", () => {
  assert.equal(previousPeriod("2027.1"), "2026.2");
  assert.equal(previousPeriod("2026.2"), "2026.1");
});

test("WhatsApp brasileiro com DDD e DDI", () => {
  assert.equal(brazilPhone("(75) 99999-1234"), "5575999991234");
  assert.equal(brazilPhone("+55 75 99999-1234"), "5575999991234");
  assert.equal(brazilPhone("99999-1234"), "");
});

test("boleto mais recente, vencimento inclusivo e reservas", () => {
  const today = "2026-12-17";
  const slip = { due: today, openKey: "1", codigoSolicitacao: "abc" };
  const old = { ...slip, openKey: null, due: "2026-12-16" };
  assert.equal(classify([], today), "none");
  assert.equal(classify([old], today), "late");
  assert.equal(classify([slip, old], today), "today");
  assert.equal(classify([{ ...slip, due: "2026-12-18" }, old], today), "open");
  assert.equal(classify([{ ...slip, openKey: null }], today), "closed");
  assert.equal(
    classify([{ ...slip, codigoSolicitacao: null }], today),
    "unknown",
  );
});
