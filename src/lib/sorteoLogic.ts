// Lógica pura del sorteo de amigo invisible (sin base de datos), para poder usarla tanto en el
// servidor como en pantallas y probarla aparte.

export type GiftType = "cualquiera" | "comprado" | "hecho";

export const GIFT_TYPE_LABELS: Record<GiftType, string> = {
  cualquiera: "Comprado o hecho por vos en el taller",
  comprado: "Comprado",
  hecho: "Hecho por vos en el taller",
};

export function isGiftType(v: string): v is GiftType {
  return v === "cualquiera" || v === "comprado" || v === "hecho";
}

/** Sortea en ronda: mezcla a todos y cada uno le regala al siguiente (el último al primero). Así
 *  nadie se saca a sí mismo y, con 3 o más, no quedan parejas cerradas (A↔B). Devuelve
 *  giver → receiver. Con menos de 2 personas no hay sorteo posible. */
export function drawCycle(ids: string[], rand: () => number = Math.random): Map<string, string> {
  if (ids.length < 2) throw new Error("Hacen falta al menos 2 personas para sortear.");
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const result = new Map<string, string>();
  shuffled.forEach((id, i) => result.set(id, shuffled[(i + 1) % shuffled.length]));
  return result;
}

/** Los montos que se pueden votar: el de la profe más las alternativas, sin repetir, de menor a
 *  mayor. */
export function amountChoices(defaultAmount: number, options: number[]): number[] {
  return Array.from(new Set([defaultAmount, ...options].filter((n) => Number.isInteger(n) && n > 0))).sort(
    (a, b) => a - b
  );
}

/** Rango permitido para un monto que propone un/a estudiante. */
export const MIN_PROPOSED_AMOUNT = 1000;
export const MAX_PROPOSED_AMOUNT = 500000;

export function isValidProposedAmount(n: number) {
  return Number.isInteger(n) && n >= MIN_PROPOSED_AMOUNT && n <= MAX_PROPOSED_AMOUNT;
}

/** Monto "democrático" de un turno: el más votado. Las opciones son el monto de la profe, las
 *  alternativas que haya puesto, y cualquier monto que haya propuesto (= votado) alguien del turno.
 *  Si nadie votó o hay empate en el primer puesto, queda el que puso la profe. */
export function winningAmount(
  defaultAmount: number,
  options: number[],
  votes: (number | null | undefined)[]
): { amount: number; counts: { amount: number; votes: number }[] } {
  const proposed = votes.filter((v): v is number => typeof v === "number");
  const choices = amountChoices(defaultAmount, [...options, ...proposed]);
  const counts = choices.map((amount) => ({ amount, votes: votes.filter((v) => v === amount).length }));
  const max = Math.max(0, ...counts.map((c) => c.votes));
  const leaders = counts.filter((c) => c.votes === max);
  const amount = max === 0 || leaders.length !== 1 ? defaultAmount : leaders[0].amount;
  return { amount, counts };
}

/** "Hoy todavía se puede anotar": sin fecha límite, o hasta ese día inclusive. */
export function signupIsOpen(signupDeadline: string | null, today: string): boolean {
  return !signupDeadline || today <= signupDeadline;
}

/** Convierte "10.000, 20000, $25.000" en [10000, 20000, 25000]. */
export function parseAmountList(text: string): number[] {
  return text
    .split(/[,;\s]+/)
    .map((p) => Number(p.replace(/[^\d]/g, "")))
    .filter((n) => Number.isInteger(n) && n > 0);
}

/** Día en que un turno hace el intercambio: su última clase (mismo día de la semana) hasta la
 *  fecha límite inclusive, salteando feriados. Null si no hay fecha límite o no se encuentra una
 *  clase en las 5 semanas anteriores. Fechas como YYYY-MM-DD. */
export function turnoDeliveryDate(deadline: string | null, weekday: number, holidays: Set<string>): string | null {
  if (!deadline) return null;
  const [y, m, d] = deadline.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  for (let i = 0; i < 35; i++) {
    const iso = date.toISOString().slice(0, 10);
    if (date.getUTCDay() === weekday && !holidays.has(iso)) return iso;
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return null;
}
