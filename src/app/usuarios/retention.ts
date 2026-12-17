export function previousPeriod(period: string) {
  const year = period.slice(0, 4);
  return period.endsWith(".2")
    ? year + ".1"
    : String(Number(year) - 1).padStart(4, "0") + ".2";
}

export function brazilPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const local = digits.length > 11 ? digits.replace(/^55/, "") : digits;
  return /^[1-9]\d(?:9\d{8}|[2-9]\d{7})$/.test(local) ? "55" + local : "";
}

type Charge = {
  due: string;
  openKey: string | null;
  codigoSolicitacao: string | null;
};
export function classify(charges: Charge[], today: string) {
  // A reissue supersedes the earlier slip. Ignore failed reservations.
  const latest =
    charges.find((c) => c.openKey) ?? charges.find((c) => c.codigoSolicitacao);
  if (!latest) return "none";
  if (!latest.codigoSolicitacao) return "unknown";
  if (latest.due < today) return "late";
  if (!latest.openKey) return "closed";
  return latest.due === today ? "today" : "open";
}

export function admissionWindow(now = new Date()) {
  const start = new Date(now);
  const end = new Date(now);
  start.setMonth(start.getMonth() - 2);
  end.setDate(end.getDate() - 2);
  return { gte: start, lte: end };
}

export type Contact = {
  id: string;
  name: string;
  phone: string;
  course: string | null;
  renewal: boolean;
  admission: boolean;
  status: ReturnType<typeof classify> | "confirmed";
  due: string | null;
  closed: boolean;
};
export type Report = {
  period: string;
  previous: string;
  capture: string;
  contacts: Contact[];
  legacy: boolean;
};
