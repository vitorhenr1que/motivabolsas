import { prisma } from "@/app/services/prisma";
import { currentCalendar, validPeriod } from "@/app/lib/scholarship";
import { assertAdminKey } from "../users/_utils";
import {
  admissionWindow,
  classify,
  previousPeriod,
  type Contact,
} from "@/app/usuarios/retention";
import { createInterHttpsAgent } from "@/app/lib/interMtls";
import { POST as getToken } from "../../inter-token/route";
import axios from "axios";

async function checkBank(request: Request, code: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(code)) throw Error();
  const token = await (await getToken(request)).json();
  if (!token.access_token) throw Error();
  const { data } = await axios.get(
    "https://cdpj.partners.bancointer.com.br/cobranca/v3/cobrancas/" + code,
    {
      httpsAgent: createInterHttpsAgent(),
      headers: {
        Authorization: "Bearer " + token.access_token,
        "x-conta-corrente": process.env.INTER_ACCOUNT,
      },
      timeout: 15000,
    },
  );
  const charge = data.cobranca ?? data;
  if (charge.codigoSolicitacao !== code || typeof charge.situacao !== "string")
    throw Error();
  return charge.situacao;
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const denied = assertAdminKey(body?.secret_key);
  if (denied) return denied;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const calendar = await currentCalendar();
    const period = body.period || calendar.renewal || calendar.capture;
    if (!validPeriod(period))
      return Response.json(
        { error: "Use um semestre como 2027.1." },
        { status: 400 },
      );
    const previous = previousPeriod(period);
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Sao_Paulo",
    }).format(new Date());
    const users = await prisma.user.findMany({
      where: {
        id: typeof body.check === "string" ? body.check : undefined,
        scholarshipReview: false,
        OR: [
          {
            scholarships: {
              some: { period, kind: "ADMISSION", refundedAt: null, confirmedAt: { not: null } },
            },
          },
          {
            currentPayment: calendar.active ? undefined : false,
            OR: [
              ...(period === calendar.capture
                ? [
                    {
                      createdAt: admissionWindow(),
                      scholarships: {
                        none: {
                          OR: [
                            { confirmedAt: { not: null } },
                            { charges: { some: { paidAt: { not: null } } } },
                            {
                              period: { not: period },
                              charges: {
                                some: { codigoSolicitacao: { not: null } },
                              },
                            },
                          ],
                        },
                      },
                    },
                  ]
                : []),
              {
                scholarships: {
                  some: {
                    OR: [
                      { period: previous, refundedAt: null, confirmedAt: { not: null } },
                      {
                        period,
                        charges: { some: { codigoSolicitacao: { not: null } } },
                      },
                    ],
                  },
                },
              },
            ],
            scholarships: {
              none: {
                period: { gte: period },
                OR: [
                  { confirmedAt: { not: null } },
                  { charges: { some: { paidAt: { not: null } } } },
                ],
              },
            },
          },
        ],
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        phone: true,
        course: true,
        scholarships: {
          where: { refundedAt: null, period: { in: [previous, period] } },
          select: {
            period: true,
            kind: true,
            confirmedAt: true,
            charges: {
              where: {
                duplicate: false,
                OR: [
                  { openKey: { not: null } },
                  { codigoSolicitacao: { not: null } },
                ],
              },
              orderBy: { createdAt: "desc" },
              select: { due: true, openKey: true, codigoSolicitacao: true },
            },
          },
        },
      },
    });
    const contacts: Contact[] = [];
    for (const { scholarships, ...student } of users) {
      const renewal = scholarships.some(
        (s) => s.period === previous && s.confirmedAt,
      );
      const target = scholarships.find((s) => s.period === period);
      if (target?.confirmedAt) {
        contacts.push({
          ...student,
          admission: true,
          renewal: false,
          status: "confirmed",
          due: null,
          closed: false,
        });
        continue;
      }
      const admission = !renewal && (!target || target.kind === "ADMISSION");
      const charges = target?.charges ?? [];
      const status = classify(charges, today);
      const slip = charges.find((c) => c.openKey) ?? charges[0];
      if (status === "unknown" || (!renewal && !admission && !slip)) continue;
      if (body.check && slip?.codigoSolicitacao) {
        return Response.json(
          { situation: await checkBank(request, slip.codigoSolicitacao) },
          { headers },
        );
      }
      contacts.push({
        ...student,
        renewal,
        admission,
        status,
        due: slip?.due ?? null,
        closed: !!slip && !slip.openKey,
      });
    }
    if (body.check)
      return Response.json(
        { error: "Registro alterado. Atualize o relatório." },
        { status: 409 },
      );
    return Response.json(
      {
        period,
        previous,
        capture: calendar.capture,
        contacts,
        legacy: !calendar.active,
      },
      { headers },
    );
  } catch {
    return Response.json(
      {
        error: body.check
          ? "Falha ao consultar o Inter."
          : "Falha ao consultar o histórico de bolsas.",
      },
      { status: 502 },
    );
  }
}
