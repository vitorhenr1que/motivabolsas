import { manualPayment } from "@/app/lib/payment-period";
import { validPeriod } from "@/app/lib/scholarship";

export async function PUT(request: Request) {
  const { id, period, operator, reason, secret_key } = await request.json().catch(() => ({}));
  const secret = process.env.ADMIN_KEY ?? process.env.NEXT_PUBLIC_ADMIN_KEY;
  if (!secret || secret_key !== secret)
    return Response.json({ error: "Chave inválida." }, { status: 403 });
  if (!validPeriod(period) || ![id, operator, reason].every((v) => typeof v === "string" && v.trim())) {
    return Response.json({ error: "Informe aluno, semestre, responsável e justificativa." }, { status: 400 });
  }
  const update = await manualPayment(id, period, operator.trim(), reason.trim());
  if (!update)
    return Response.json(
      { error: "Confira se o semestre está disponível, se o pagamento já foi confirmado ou se há revisão pendente." },
      { status: 409 },
    );
  return Response.json({ update });
}
