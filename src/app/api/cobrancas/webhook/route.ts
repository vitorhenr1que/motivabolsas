import { prisma } from "@/app/services/prisma";
import { registerInterPayment } from "@/app/lib/payment-period";
import { studentStatus } from "@/app/lib/scholarship";
import { createInterHttpsAgent } from "@/app/lib/interMtls";
import { POST as getToken } from "../../inter-token/route";
import axios from "axios";

export const runtime = "nodejs";

function notifyWebhook(path: string, body: unknown) {
  axios
    .post(`https://webhook.fazag.edu.br:8443/webhook/${path}`, body, { timeout: 5000 })
    .catch(() => console.error("Falha ao comunicar pagamento ao N8N", path));
}

export async function POST(req: Request) {
  try {
    const payload = await req.json();
    const events = Array.isArray(payload) ? payload : [payload];
    const token = await (await getToken(req)).json();
    if (!token.access_token) throw new Error("Inter indisponível");
    for (const event of events) {
      const code = event.codigoSolicitacao;
      if (typeof code !== "string" || !/^[a-zA-Z0-9-]+$/.test(code)) throw new Error("Código inválido");
      // The callback is a signal. Only the bank's own record authorizes a payment.
      const response = await axios.get(
        `https://cdpj.partners.bancointer.com.br/cobranca/v3/cobrancas/${code}`,
        {
          httpsAgent: createInterHttpsAgent(),
          headers: {
            Authorization: `Bearer ${token.access_token}`,
            "x-conta-corrente": process.env.INTER_ACCOUNT,
          },
          timeout: 15000,
        },
      );
      const charge = response.data.cobranca ?? response.data;
      if (charge.codigoSolicitacao !== code) throw new Error("Cobrança divergente");
      const verified = { ...event, ...charge };
      const message = { event: Array.isArray(payload) ? [verified] : verified };
      if (["RECEBIDO", "MARCADO_RECEBIDO"].includes(charge.situacao)) {
        const getPaidUser = await registerInterPayment(code, charge.seuNumero);
        if (getPaidUser) notifyWebhook("recebido", { getPaidUser, ...message });
      } else if (["CANCELADO", "EXPIRADO"].includes(charge.situacao)) {
        await prisma.scholarshipCharge.updateMany({
          where: { codigoSolicitacao: code, paidAt: null },
          data: { openKey: null },
        });
      } else if (charge.situacao === "A_RECEBER") {
        const attempt = await prisma.scholarshipCharge.findUnique({
          where: { codigoSolicitacao: code },
          include: { scholarship: true },
        });
        if (!attempt?.openKey || attempt.scholarship.confirmedAt) continue;
        const { userId, period } = attempt.scholarship;
        const state = await studentStatus(userId);
        if (state.review || state.closed || state.target !== period || state.currentPayment) continue;
        const userInfo = await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: {
            id: true,
            phone: true,
            name: true,
            course: true,
            instituition: true,
            cpf: true,
            discount: true,
            createdAt: true,
            addresses: { select: { city: true } },
          },
        });
        notifyWebhook("a-receber", {
          userInfo: { ...userInfo, period, renovacao: state.renovacao },
          ...message,
        });
      }
    }
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Falha ao verificar cobrança no Inter." }, { status: 500 });
  }
}
