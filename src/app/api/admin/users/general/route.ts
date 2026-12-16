import { currentCalendar, filters, present } from "@/app/lib/scholarship";
import { prisma } from "@/app/services/prisma";
import { assertAdminKey, buildCommonWhere, parsePaging, userSelect } from "../_utils";
import type { Prisma } from "@/generated/prisma";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));

  const {
    page = 0,
    secret_key,
    onlyPaid = false,
    search,
    dateFrom,
    dateTo,
    uf,
    city,
    course,
  } = body as {
    page?: number;
    secret_key?: string;
    onlyPaid?: boolean;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    uf?: string;
    city?: string;
    course?: string;
  };
  if (!secret_key) {
    return Response.json({ error: "secret_key é obrigatório." }, { status: 400 });
  }

  const authErr = assertAdminKey(secret_key);
  if (authErr) return authErr;

  try {
    const selection = filters(await currentCalendar(), body.period);
    const { take, skip, currentPage } = parsePaging(page);

    const commonWhere = buildCommonWhere({ search, dateFrom, dateTo, uf, city, course });

    const where: Prisma.UserWhereInput = {
      ...commonWhere,
      ...(onlyPaid ? selection.paid : {}),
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

    const totalPages = Math.ceil(totalItems / take);

    return Response.json({ users: await present(users, body.period), totalItems, totalPages, currentPage });
  } catch (e) {
    return Response.json({ error: "Erro ao buscar usuários." }, { status: 500 });
  }
}