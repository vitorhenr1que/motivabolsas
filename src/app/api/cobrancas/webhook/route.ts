import { prisma } from "@/app/services/prisma";
import { registerInterPayment } from "@/app/lib/payment-period";
import { studentStatus } from "@/app/lib/scholarship";
import { connectInter, failure, reference } from "@/app/lib/inter-charge";
import axios from "axios";

export const runtime = "nodejs";

function notifyWebhook(path: string, body: unknown) {
  axios
    .post(`https://webhook.fazag.edu.br:8443/webhook/${path}`, body, { timeout: 5000 })
    .catch(() => console.error("Falha ao comunicar pagamento ao N8N", path));
}

export async function POST(req: Request) {
  const started = Date.now();
  let stage = "payload";
  let ref: string | undefined;
  try {
    const payload = await req.json();
    const events = Array.isArray(payload) ? payload : [payload];
    stage = "auth";
    console.log("[inter.webhook] received", { count: events.length });
    const lookup = await connectInter(req);
    for (const event of events) {
      stage = "lookup";
      const code = event?.codigoSolicitacao;
      ref = typeof code === "string" ? reference(code) : undefined;
      console.log("[inter.webhook] lookup", { ref });
      const charge = await lookup(code);
      stage = "database";
      console.log("[inter.webhook] verified", { ref, status: charge.situacao });
      const verified = { ...event, ...charge };
      const message = { event: Array.isArray(payload) ? [verified] : verified };
      if (["RECEBIDO", "MARCADO_RECEBIDO"].includes(charge.situacao)) {
        const getPaidUser = await registerInterPayment(code, charge.seuNumero);
        console.log("[inter.webhook] payment", { ref, confirmed: !!getPaidUser });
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
        if (!attempt?.openKey || (attempt.scholarship.confirmedAt && !attempt.scholarship.refundedAt)) continue;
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
    console.log("[inter.webhook] complete", { elapsedMs: Date.now() - started });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[inter.webhook] failed", { stage, ref, elapsedMs: Date.now() - started, ...failure(error) });
    return Response.json({ error: "Falha ao verificar cobrança no Inter." }, { status: 500 });
  }
}
