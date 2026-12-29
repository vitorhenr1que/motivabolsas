import { prisma } from "@/app/services/prisma";
import { studentStatus, validPeriod } from "@/app/lib/scholarship";
import { NextResponse } from 'next/server';
import { calcularSemestre } from '../../scripts/calcularSemestre';
import { calcularDesconto } from '../../scripts/calcularDesconto';
import {
  exportGoogleDocAsPDF,
  replaceTextsAndImagesInGoogleDoc,
  duplicateGoogleDoc,
  deleteGoogleDoc,
  listImageObjectIds
} from '../../services/googleApisAuth';

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  let newFileId = ''; // o finally não pega variáveis de dentro do try
  const url = new URL(request.url);
  // O proxy termina o TLS; request.url pode apontar para a porta HTTP interna.
  const publicHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim()
    || request.headers.get('host');
  if (publicHost) {
    url.port = '';
    url.host = publicHost;
  }
  const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  if (protocol === 'https' || protocol === 'http') url.protocol = `${protocol}:`;
  const baseUrl = url.origin;

  try {
    const body = await request.json();
    const { newName, id } = body;
    const state = await studentStatus(id);
    const { name, course, instituition, cpf, discount, createdAt } = await prisma.user.findUniqueOrThrow({
      where: { id }, select: { name: true, course: true, instituition: true, cpf: true, discount: true, createdAt: true },
    });
    if (state.review || !course || (!state.activePeriod && !state.currentPayment)) return NextResponse.json({ error: "Bolsa sem confirmação." }, { status: 409 });
    const period = state.activePeriod ? (validPeriod(body.period) ? body.period : state.target) : calcularSemestre(new Date());
    const confirmed = !state.activePeriod ? null : await prisma.scholarshipPeriod.findUnique({
      where: { userId_period: { userId: id, period } }, select: { confirmedAt: true, refundedAt: true },
    });
    if (state.activePeriod && (!confirmed?.confirmedAt || confirmed.refundedAt)) return NextResponse.json({ error: "Semestre não confirmado." }, { status: 409 });
    console.log('Curso: ', course, 'Desconto: ', discount)
    const ies = instituition ?? '';
    const fileId =
      ies.toUpperCase() === "FAZAG"
        ? "1BWGjxinMQS3CJIVGml3JI25CiFVxTcsCg7bKALDNBI4"
        : "1fh6VNGlWVydrYG1ePnzFH_89lSgt_o3thOzV_YfVna4";

    if (!fileId || typeof fileId !== 'string') {
      return NextResponse.json({ error: 'fileId inválido.' }, { status: 400 });
    }

    // 1) Duplicar doc
    newFileId = await duplicateGoogleDoc(
      fileId,
      newName || 'Comprovante de Bolsa - Motiva Bolsas'
    );

    if (!newFileId) {
      return NextResponse.json(
        { error: 'Erro ao criar cópia do comprovante.' },
        { status: 500 }
      );
    }

    console.log("Novo documento:", newFileId);

    // 2) Pegar image_id do doc duplicado
    const [imageObjectId] = await listImageObjectIds(newFileId);
    if (!imageObjectId) {
      throw new Error('Imagem do QR code não encontrada no modelo do comprovante.');
    }
    const qrCodeUrl = new URL('/api/qrcode', baseUrl);
    qrCodeUrl.searchParams.set('text', new URL(`/consulta/${id}${state.activePeriod ? "?period=" + period : ""}`, baseUrl).href);

    // 3) Substituir textos e imagem
    await replaceTextsAndImagesInGoogleDoc(
      newFileId,
      [
        { searchText: `{{DATA_PAGAMENTO}}`, replaceText: `${(confirmed?.confirmedAt ?? new Date()).toLocaleDateString("pt-BR", { timeZone: "America/Bahia" })}` },
        { searchText: `{{DATA_ATUAL}}`, replaceText: `${new Date().toLocaleDateString('pt-BR')}` },
        { searchText: `{{HORARIO_ATUAL}}`, replaceText: `${new Date().toLocaleTimeString('pt-BR')}` },
        { searchText: `{{NOME_ALUNO}}`, replaceText: `${name}` },
        { searchText: `{{CPF}}`, replaceText: `${cpf}` },
        { searchText: `{{CURSO}}`, replaceText: `${course.toUpperCase()}` },
        { searchText: `{{DESC}}`, replaceText: `${calcularDesconto(course, discount)}` },
        { searchText: `{{IES}}`, replaceText: ies },
        { searchText: `{{PERIODO}}`, replaceText: period },
        { searchText: `{{INGRESSO}}`, replaceText: state.admission ?? calcularSemestre(createdAt) }
      ],
      [
        {
          imageObjectId,
          imageUrl: qrCodeUrl.href
        }
      ]
    );

    // 4) Exportar para PDF (Buffer)
    const pdfBuffer = await exportGoogleDocAsPDF(newFileId);

    // 5) Retornar como download (Buffer -> Uint8Array)
    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="documento.pdf"',
        'x-document-id': newFileId
      }
    });
  } catch (error: any) {
    console.error('Erro ao duplicar:', error);

    const details =
      error?.response?.data || // quando é erro de axios (ex: find-image-doc-id)
      error?.errors ||         // padrão googleapis em alguns casos
      error?.message ||        // padrão JS
      "Erro desconhecido";

    return NextResponse.json(
      { error: 'Erro ao duplicar documento.', details },
      { status: 500 }
    );
  } finally {
    // 6) Excluir doc duplicado após responder
    if (newFileId) {
      try {
        await deleteGoogleDoc(newFileId);
      } catch (deletionError) {
        console.error('Erro ao deletar o documento:', deletionError);
      }
    }
  }
}
