import { createHash } from "node:crypto";
import axios from "axios";
import { createInterHttpsAgent } from "./interMtls";
import { POST as getToken } from "../api/inter-token/route";

export function reference(code: string) {
  return createHash("sha256").update(code).digest("hex").slice(0, 12);
}

// Never serialize Axios/Prisma errors: they may contain credentials or student data.
export function failure(error: unknown) {
  const e = error as { code?: string; response?: { status?: number } };
  return {
    code: e?.code && /^(P\d{4}|E[A-Z_]+)$/.test(e.code) ? e.code : "UNKNOWN",
    status: e?.response?.status,
  };
}

export async function connectInter(req: Request) {
  const response = await getToken(req);
  const token = await response.json();
  if (!token.access_token) throw Object.assign(new Error("Inter indisponível"), { response });
  const httpsAgent = createInterHttpsAgent();
  return async (code: string) => {
    if (typeof code !== "string" || !/^[a-zA-Z0-9-]+$/.test(code)) throw new Error("Código inválido");
    const { data } = await axios.get(
      `https://cdpj.partners.bancointer.com.br/cobranca/v3/cobrancas/${code}`,
      {
        httpsAgent,
        headers: {
          Authorization: `Bearer ${token.access_token}`,
          "x-conta-corrente": process.env.INTER_ACCOUNT,
        },
        timeout: 15000,
      },
    );
    const charge = data.cobranca ?? data;
    if (charge.codigoSolicitacao !== code || typeof charge.situacao !== "string")
      throw new Error("Cobrança divergente");
    return charge;
  };
}
