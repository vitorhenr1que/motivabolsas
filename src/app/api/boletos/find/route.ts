import axios from "axios";
import { createInterHttpsAgent } from "../../../lib/interMtls";
import { prisma } from "../../../services/prisma";

type Boleto = {
  cobranca: { codigoSolicitacao: string; [key: string]: unknown };
  [key: string]: unknown;
};

export const runtime = "nodejs";

const contaCorrente = process.env.INTER_ACCOUNT;

export async function POST(req: Request) {
  try {
    // --- Validações de ambiente ---
    if (!contaCorrente) {
      return Response.json({ error: "INTER_ACCOUNT não configurada no .env" }, { status: 500 });
    }

    const { interToken, initialDate, finalDate, cpf } = await req.json();

    // --- Validações básicas do request ---
    if (!interToken) {
      return Response.json({ error: "interToken não informado." }, { status: 400 });
    }
    if (!initialDate || !finalDate) {
      return Response.json({ error: "initialDate e finalDate são obrigatórios." }, { status: 400 });
    }
    if (!cpf) {
      return Response.json({ error: "cpf (cpfCnpjPessoaPagadora) é obrigatório." }, { status: 400 });
    }

    // --- Sanitize CPF (apenas números) ---
    const cpfSanitized = cpf.replace(/\D/g, "");

    // --- Agent mTLS (cert + key) ---
    const agent = createInterHttpsAgent();

    // Endpoint do Inter
    const url = "https://cdpj.partners.bancointer.com.br/cobranca/v3/cobrancas";

    // --- GET com query params ---
    // Axios monta a query string a partir de "params".
    const loadPage = (page: number) => axios.get(url, {
      httpsAgent: agent,
      params: {
        dataInicial: initialDate, // esperado: YYYY-MM-DD
        dataFinal: finalDate,     // esperado: YYYY-MM-DD
        cpfCnpjPessoaPagadora: cpfSanitized,
        "paginacao.itensPorPagina": 100,
        "paginacao.paginaAtual": page,
      },
      headers: {
        Authorization: `Bearer ${interToken}`,
        "x-conta-corrente": contaCorrente,
        // Em GET não precisa Content-Type, mas não atrapalha.
        "Content-Type": "application/json",
      },
      timeout: 20_000,
    });

    const resp = await loadPage(0);
    const cobrancas: Boleto[] = [...resp.data.cobrancas];
    for (let page = 1; page < resp.data.totalPaginas; page++) {
      const { data } = await loadPage(page);
      cobrancas.push(...data.cobrancas);
    }
    const codes = new Set(cobrancas.map(item => item.cobranca.codigoSolicitacao));
    if (codes.size !== cobrancas.length || codes.size !== resp.data.totalElementos) {
      return Response.json({ error: "Histórico incompleto. Tente novamente." }, { status: 502 });
    }
    const periods = await prisma.paymentPeriod.findMany({
      where: { codigoSolicitacao: { in: cobrancas.map(item => item.cobranca.codigoSolicitacao) } },
      select: { codigoSolicitacao: true, period: true },
    });
    const periodsByCode = new Map(periods.map(item => [item.codigoSolicitacao, item.period]));

    const charges = await prisma.scholarshipCharge.findMany({
      where: { codigoSolicitacao: { in: cobrancas.map(item => item.cobranca.codigoSolicitacao) } },
      select: { codigoSolicitacao: true, openKey: true, resumeRefundAt: true, scholarship: { select: { period: true, refundedAt: true } } },
    });
    for (const charge of charges) if (charge.codigoSolicitacao) periodsByCode.set(charge.codigoSolicitacao, charge.scholarship.period);

    const resumptions = new Set(charges.filter(c => c.openKey && c.resumeRefundAt &&
      c.resumeRefundAt.getTime() === c.scholarship.refundedAt?.getTime()).map(c => c.codigoSolicitacao));
    return Response.json({
      ...resp.data,
      totalPaginas: cobrancas.length ? 1 : 0,
      numeroDeElementos: cobrancas.length,
      tamanhoPagina: cobrancas.length,
      ultimaPagina: true,
      cobrancas: cobrancas.map(item => ({
        ...item,
        cobranca: {
          ...item.cobranca,
          resumption: resumptions.has(item.cobranca.codigoSolicitacao),
          period: periodsByCode.get(item.cobranca.codigoSolicitacao) ?? null,
        },
      })),
    }, { status: 200 });
  } catch (err: any) {
    const status = err?.response?.status ?? 400;
    const interData = err?.response?.data ?? null;

    console.error("Erro /api/boletos/find:", err.message);
    if (interData) {
      console.error("Detalhes do Inter:", JSON.stringify(interData, null, 2));
    }

    return Response.json(
      {
        error: err?.message ?? "Erro ao listar cobranças no Inter",
        inter: interData,
      },
      { status }
    );
  }
}
