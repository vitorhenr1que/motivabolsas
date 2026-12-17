"use client";

import Link from "next/link";
import { useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { brazilPhone, type Contact, type Report } from "../retention";
import s from "./style.module.scss";

const labels = {
  confirmed: "Confirmada",
  open: "A vencer",
  today: "Vence hoje",
  late: "Vencido",
  closed: "Encerrado",
  none: "Sem boleto",
  unknown: "Em análise",
};
const groups = {
  all: "Todas as pendências",
  admission: "Adesões pendentes",
  confirmed: "Adesões confirmadas",
  renewal: "Sem renovação",
  none: "Sem boleto",
  pending: "Em aberto",
  today: "Vencem hoje",
  late: "Vencidos",
  expired: "Expiração confirmada",
};
type Group = keyof typeof groups;
const bankLabels: Record<string, string> = {
  EXPIRADO: "Expirado",
  CANCELADO: "Cancelado",
  RECEBIDO: "Pago",
  MARCADO_RECEBIDO: "Pago",
  A_RECEBER: "A receber",
};

function message(c: Contact, period: string) {
  const topic = c.admission
    ? "a adesão à sua bolsa"
    : "a renovação da sua bolsa";
  const text =
    "Olá, " +
    c.name.trim().split(/\s+/)[0] +
    (c.status === "confirmed"
      ? "! Aqui é da equipe Motiva Bolsas. Você tem alguma dúvida sobre "
      : "! Aqui é da equipe Motiva Bolsas. Podemos ajudar com ") +
    topic +
    " para " +
    period +
    "?";
  return (
    "https://wa.me/" +
    brazilPhone(c.phone) +
    "?text=" +
    encodeURIComponent(text)
  );
}

async function query(secret_key: string, period: string, check?: string) {
  const response = await fetch("/api/admin/retention", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret_key, period, check }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function Results({ report, token }: { report: Report; token: string }) {
  const [group, setGroup] = useState<Group>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [bank, setBank] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  async function verify(id: string) {
    setError("");
    setBank((old) => ({ ...old, [id]: "..." }));
    try {
      const result = await query(token, report.period, id);
      setBank((old) => ({ ...old, [id]: result.situation }));
    } catch (e) {
      setBank((old) => ({ ...old, [id]: "" }));
      setError(e instanceof Error ? e.message : "Falha na consulta.");
    }
  }
  function matches(c: Contact, key: Group) {
    if (c.status === "confirmed") return key === "confirmed";
    if (key === "confirmed") return false;
    if (key === "admission") return c.admission;
    if (key === "all") return true;
    if (key === "renewal") return c.renewal;
    if (bank[c.id] === "CANCELADO") return false;
    if (bank[c.id] === "EXPIRADO") return key === "expired" || key === "late";
    if (key === "pending") return c.status === "open" || c.status === "today";
    if (key === "expired") return false;
    return c.status === key;
  }
  const normalize = (str: string) =>
    str
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  const term = normalize(search.trim());
  const contacts = report.contacts.filter(
    (c) => !["RECEBIDO", "MARCADO_RECEBIDO"].includes(bank[c.id]),
  );
  const rows = contacts.filter(
    (c) =>
      matches(c, group) &&
      (normalize([c.name, c.course, c.phone].join(" ")).includes(term) ||
        (/^\d+$/.test(term) && c.phone.replace(/\D/g, "").includes(term))),
  );
  const last = Math.max(0, Math.ceil(rows.length / 20) - 1);
  const current = Math.min(page, last);
  const paid = report.contacts.length - contacts.length;
  return (
    <>
      <h2>Contatos de {report.period}</h2>
      <p>
        Adesões pendentes incluem quem emitiu boleto de primeira adesão no
        semestre.
        {report.period === report.capture
          ? " Também aparecem novos cadastros sem boleto feitos entre dois meses e dois dias atrás."
          : " Para ver novos cadastros sem boleto, consulte a captação de " +
            report.capture +
            "."}
      </p>
      <p>
        Sem renovação inclui quem confirmou a bolsa em {report.previous} e ainda
        não confirmou em {report.period}. Os grupos podem se sobrepor.
      </p>
      {report.legacy && (
        <p role="alert">
          Histórico por semestre ainda não ativado. A lista pode estar
          incompleta.
        </p>
      )}
      <div className={s.metrics}>
        {(Object.keys(groups) as Group[]).map((key) => (
          <button
            key={key}
            aria-pressed={group === key}
            onClick={() => {
              setGroup(key);
              setPage(0);
            }}
          >
            <strong>{contacts.filter((c) => matches(c, key)).length}</strong>
            {groups[key]}
          </button>
        ))}
      </div>
      <p>
        Vencidos incluem boletos encerrados após emissão, inclusive possíveis
        cancelamentos. Consulte o Inter antes de entrar em contato. A
        confirmação de expiração vale apenas nesta consulta.
      </p>
      {!!paid && (
        <p role="status">
          O Inter confirmou pagamento em {paid} registro(s). Removidos da lista
          de contato.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={s.toolbar}>
        <h3 aria-live="polite">
          {groups[group]} ({rows.length})
        </h3>
        <input
          type="search"
          aria-label="Buscar contatos"
          placeholder="Nome, curso ou telefone"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
        />
      </div>
      <div className={s.list}>
        {rows.slice(current * 20, current * 20 + 20).map((c) => {
          const state = bank[c.id];
          return (
            <article key={c.id}>
              <div>
                <b>{c.name}</b>
                <small>{c.course || "Curso não informado"}</small>
              </div>
              <div>
                {c.admission
                  ? "Adesão"
                  : c.renewal
                    ? "Sem renovação"
                    : "Renovação"}
                <small>{c.phone || "Sem telefone"}</small>
              </div>
              <div>
                <b className={c.status === "late" ? s.late : ""}>
                  {state === "CANCELADO" || state === "EXPIRADO"
                    ? bankLabels[state]
                    : labels[c.status]}
                </b>
                <small>
                  {c.due?.split("-").reverse().join("/")}
                  {c.closed && " · Encerrado"}
                </small>
              </div>
              <div>
                {c.due && (
                  <button
                    className={s.check}
                    disabled={state === "..."}
                    onClick={() => verify(c.id)}
                  >
                    {state
                      ? "Inter · " + (bankLabels[state] ?? state)
                      : "Consultar Inter"}
                  </button>
                )}
              </div>
              {brazilPhone(c.phone) ? (
                <a
                  className={s.whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  href={message(c, report.period)}
                >
                  <FaWhatsapp size={18} /> WhatsApp
                </a>
              ) : (
                <small>Confira o telefone</small>
              )}
            </article>
          );
        })}
        {!rows.length && (
          <p>
            {group === "expired"
              ? "Use Consultar Inter nos boletos vencidos para confirmar a expiração."
              : "Nenhum contato encontrado com esses filtros."}
          </p>
        )}
      </div>
      {last > 0 && (
        <div className={s.toolbar}>
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            Anterior
          </button>
          {current + 1} de {last + 1}
          <button
            disabled={current === last}
            onClick={() => setPage(current + 1)}
          >
            Próxima
          </button>
        </div>
      )}
    </>
  );
}

export default function Reports() {
  const [token, setToken] = useState("");
  const [period, setPeriod] = useState("");
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <section className={s.page}>
      <Link href="/usuarios">← Painel administrativo</Link>
      <h1>Retenção de alunos</h1>
      <p>
        Veja quem ainda precisa renovar a bolsa e acompanhe os boletos sem
        pagamento registrado.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setReport(undefined);
          try {
            setReport(await query(token, period));
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Não foi possível carregar os dados.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Chave de administrador
          <input
            type="password"
            required
            disabled={busy}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setReport(undefined);
            }}
          />
        </label>
        <label>
          Semestre de destino
          <input
            placeholder="Renovação ou captação atual"
            pattern="[0-9]{4}\.[12]"
            maxLength={6}
            disabled={busy}
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value);
              setReport(undefined);
            }}
          />
        </label>
        <button disabled={busy}>
          {busy
            ? "Consultando…"
            : report
              ? "Atualizar relatório"
              : "Gerar relatório"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {report && <Results report={report} token={token} />}
    </section>
  );
}
