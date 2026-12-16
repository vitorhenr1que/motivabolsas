import { currentCalendar, filters } from "@/app/lib/scholarship";
import { prisma } from "@/app/services/prisma";
import { assertAdminKey, buildCommonWhere } from "../_utils";
import type { Prisma } from "@/generated/prisma";

export const maxDuration = 30;

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));

  const { secret_key, search, uf, city, dateFrom, dateTo, course } = body as {
    secret_key?: string;
    search?: string;
    uf?: string;
    city?: string;
    dateFrom?: string;
    dateTo?: string;
    course?: string;
  };
  if (!secret_key) {
    return Response.json({ error: "secret_key é obrigatório." }, { status: 400 });
  }

  const authErr = assertAdminKey(secret_key);
  if (authErr) return authErr;

  try {
    const selection = filters(await currentCalendar(), body.period);
    const commonWhere = buildCommonWhere({ search, uf, city, dateFrom, dateTo, course });

    const where: Prisma.UserWhereInput = {
      ...commonWhere,
      ...selection.admission,
    };

    const grouped = await prisma.user.groupBy({
      by: ["course"],
      where,
      _count: { _all: true },
      // ❌ não usar orderBy com _all (dá erro de tipo)
    });

    const courses = grouped
      .map((g) => ({
        course: g.course?.trim() ? g.course : "NÃO INFORMADO",
        total: g._count._all,
      }))
      .sort((a, b) => b.total - a.total); // ✅ ordena aqui

    const totalAlunos = courses.reduce((acc, c) => acc + c.total, 0);

    return Response.json({ totalAlunos, courses });
  } catch {
    return Response.json({ error: "Erro ao buscar cursos (novos)." }, { status: 500 });
  }
}