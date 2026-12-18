const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, modules) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, Response, Map, console: { error() {}, log() {} },
    process: { env: { INTER_ACCOUNT: 'test' } },
    require(name) {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
  });
  return exports;
}

function setup() {
  const records = new Map();
  const notifications = [];
  const bank = new Map();
  const prisma = {
    scholarshipCharge: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    paymentPeriod: {
      findMany: async ({ where }) => [...records.values()].filter(row => where.codigoSolicitacao.in.includes(row.codigoSolicitacao)),
    },
  };
  async function registerInterPayment(code, cpf) {
    if (cpf !== 'valid-cpf') throw Error("CPF");
    if (records.has(code)) return null;
    records.set(code, { codigoSolicitacao: code, period: bank.get(code)?.period ?? "2027.1" });
    return { id: "user" };
  }
  const inter = load('src/app/lib/inter-charge.ts', {
    'node:crypto': require('node:crypto'),
    './interMtls': { createInterHttpsAgent: () => ({}) },
    '../api/inter-token/route': { POST: async () => Response.json({ access_token: 'test' }) },
    axios: { get: async url => ({ data: { cobranca: bank.get(url.split('/').pop()) } }) },
  });
  const webhook = load('src/app/api/cobrancas/webhook/route.ts', {
    '@/app/services/prisma': { prisma },
    '@/app/lib/payment-period': { registerInterPayment },
    '@/app/lib/scholarship': {},
    '@/app/lib/inter-charge': inter,
    axios: {
      post: async (...args) => { notifications.push(args); },
    },
  });
  return { prisma, webhook, registerInterPayment, bank, notifications, records: () => records };
}

const request = payload => new Request('http://localhost', { method: 'POST', body: JSON.stringify(payload) });
const event = (code, status = 'RECEBIDO') => ({ codigoSolicitacao: code, seuNumero: 'valid-cpf', situacao: status });

test('checks the bank before applying a batch and retries without notifying twice', async () => {
  const app = setup();
  app.bank.set('one', event('one'));
  app.bank.set('two', event('two', 'MARCADO_RECEBIDO'));
  app.bank.set('ignored', event('ignored', 'CANCELADO'));
  const payload = [event('one'), event('two'), event('ignored')];
  for (let i = 0; i < 2; i++) assert.equal((await app.webhook.POST(request(payload))).status, 200);
  assert.deepEqual([...app.records().keys()], ['one', 'two']);
  assert.equal(app.notifications.length, 2);
  assert.equal(app.notifications[1][1].event[0].codigoSolicitacao, 'two');
});

test('rejects confirmations without a charge reference', async () => {
  const app = setup();
  assert.equal((await app.webhook.POST(request(event('')))).status, 500);
  assert.equal(app.records().size, 0);
});

test('history uses saved periods and leaves legacy payments without an invented period', async () => {
  const app = setup();
  await app.registerInterPayment('saved', 'valid-cpf');

  const find = load('src/app/api/boletos/find/route.ts', {
    '../../../services/prisma': { prisma: app.prisma },
    '../../../lib/interMtls': { createInterHttpsAgent: () => ({}) },
    axios: { get: async () => ({ data: {
      totalElementos: 2,
      cobrancas: [
        { cobranca: { codigoSolicitacao: 'saved', dataVencimento: '2028-08-01' } },
        { cobranca: { codigoSolicitacao: 'legacy', dataVencimento: '2025-01-01' } },
      ],
    } }) },
  });
  const response = await find.POST(request({ interToken: 'test', initialDate: '2025-01-01', finalDate: '2028-12-31', cpf: '12345678900' }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.cobrancas[0].cobranca.period, '2027.1');
  assert.equal(result.cobrancas[1].cobranca.period, null);
  assert.equal(result.totalElementos, 2);
});

test('never credits a mismatched bank response or trusts the callback status', async () => {
  const app = setup();
  app.bank.set('one', event('other'));
  assert.equal((await app.webhook.POST(request(event('one')))).status, 500);
  app.bank.set('one', event('one', 'EXPIRADO'));
  assert.equal((await app.webhook.POST(request(event('one')))).status, 200);
  assert.equal(app.records().size, 0);
  assert.equal(app.notifications.length, 0);
});
