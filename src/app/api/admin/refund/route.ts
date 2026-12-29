import { manualRefund } from "@/app/lib/payment-period";
import { validPeriod } from "@/app/lib/scholarship";

export async function PUT(request: Request) {
  const { id, period, operator, reason, secret_key } = (await request.json().catch(() => null)) ?? {};
  const secret = process.env.ADMIN_KEY ?? process.env.NEXT_PUBLIC_ADMIN_KEY;
  if (!secret || secret_key !== secret)
    return Response.json({ error: "Chave inválida." }, { status: 403 });
  if (!validPeriod(period) || ![id, operator, reason].every(v => typeof v === "string" && v.trim())
      || operator.length > 191 || reason.length > 4000)
    return Response.json({ error: "Confira aluno, semestre, responsável e justificativa do reembolso." }, { status: 400 });

  if (!await manualRefund(id, period, operator.trim(), reason.trim()))
    return Response.json({ error: "Bolsa indisponível para cancelamento. Atualize o cadastro e confira o semestre e o histórico." }, { status: 409 });
  return Response.json({ refunded: true });
}
