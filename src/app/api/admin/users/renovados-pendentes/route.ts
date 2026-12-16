import { currentCalendar, filters, present } from "@/app/lib/scholarship";
import { prisma } from "@/app/services/prisma";
import { assertAdminKey, buildCommonWhere, parsePaging, userSelect } from "../_utils";
import type { Prisma } from "@/generated/prisma";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const { page = 0, secret_key, search, dateFrom, dateTo, uf, city, course } = body;

  if (!secret_key) return Response.json({ error: "secret_key é obrigatório." }, { status: 400 });
  const authErr = assertAdminKey(secret_key);
  if (authErr) return authErr;

  try {
    const calendar = await currentCalendar();
    const selection = filters(calendar, body.period);
    const { take, skip, currentPage } = parsePaging(page);
    const commonWhere = buildCommonWhere({ search, dateFrom, dateTo, uf, city, course });

    const where: Prisma.UserWhereInput = {
      ...commonWhere,
      ...selection.pending,
    };

    const [totalItems, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: { createdAt: "desc" },
        take,
        skip,
      }),
    ]);

    return Response.json({
      users: await present(users, body.period || calendar.renewal),
      totalItems,
      totalPages: Math.ceil(totalItems / take),
      currentPage,
    });
  } catch {
    return Response.json({ error: "Erro ao buscar renovados pendentes." }, { status: 500 });
  }
}