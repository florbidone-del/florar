import "server-only";
import { prisma } from "@/lib/prisma";
import { notifyStudents } from "@/lib/push";
import { DIAS, capitalize, todayISO } from "@/lib/domain";
import {
  amountChoices,
  isGiftType,
  signupIsOpen,
  turnoDeliveryDate,
  winningAmount,
  type GiftType,
} from "@/lib/sorteoLogic";

/** Año de la edición actual del sorteo (el de fin de año). */
export function sorteoYear() {
  return Number(todayISO().slice(0, 4));
}

export function turnoKey(weekday: number, slotId: string) {
  return `${weekday}_${slotId}`;
}

type SlotRow = { id: string; start: string; end: string; weekdays: number[]; order: number };

/** Feriados cargados, como YYYY-MM-DD, para no poner la entrega de un turno en un feriado. */
export async function holidaySet() {
  const rows = await prisma.holiday.findMany({ select: { date: true } });
  return new Set(rows.map((h) => h.date.toISOString().slice(0, 10)));
}

function turnoLabel(slots: SlotRow[], weekday: number, slotId: string) {
  const slot = slots.find((s) => s.id === slotId);
  return slot ? `${capitalize(DIAS[weekday])} ${slot.start}–${slot.end}` : capitalize(DIAS[weekday]);
}

export type SorteoMessageDTO = { id: string; mine: boolean; body: string; createdAt: string };

export type StudentSorteoData = {
  year: number;
  giftType: GiftType;
  /** Fecha límite general de entrega que puso la profe. */
  deliveryDeadline: string | null;
  /** Día en que entrega su turno: su última clase hasta la fecha límite (sin feriados). */
  turnoDeliveryDate: string | null;
  signupDeadline: string | null;
  signupOpen: boolean;
  /** Turno en el que participa (o participaría, si todavía no se anotó). */
  turnoLabel: string;
  /** La profe lo/la pasó a otro turno solo para el sorteo. */
  moved: boolean;
  enrolled: boolean;
  participantCount: number;
  defaultAmount: number;
  choices: { amount: number; votes: number }[];
  myVote: number | null;
  /** Tope vigente: el fijado al sortear, o el que va ganando la votación si todavía no se sorteó. */
  amount: number;
  hint: string;
  drawn: boolean;
  /** A quién le regala. "missing" = se sorteó pero esa persona ya no está (hay que re-sortear). */
  giveTo: { name: string; hint: string | null } | "missing" | null;
  /** Conversación con la persona a la que le regalo (yo soy anónimo/a). */
  giverThread: SorteoMessageDTO[];
  /** Conversación con mi amigo invisible (no sé quién es). */
  receiverThread: SorteoMessageDTO[];
  hasSecretSanta: boolean;
};

/** Datos de la pestaña "Sorteo" del/de la estudiante; null si no hay sorteo activo este año. */
export async function loadStudentSorteo(studentId: string): Promise<StudentSorteoData | null> {
  const sorteo = await prisma.sorteo.findUnique({ where: { year: sorteoYear() } });
  if (!sorteo || !sorteo.active) return null;

  const [student, slots, me, holidays] = await Promise.all([
    prisma.student.findUnique({ where: { id: studentId } }),
    prisma.slot.findMany(),
    prisma.sorteoParticipant.findUnique({ where: { sorteoId_studentId: { sorteoId: sorteo.id, studentId } } }),
    holidaySet(),
  ]);
  if (!student) return null;

  const weekday = me?.weekday ?? student.defaultWeekday;
  const slotId = me?.slotId ?? student.defaultSlotId;
  const [turnoParticipants, drawnTurno] = await Promise.all([
    prisma.sorteoParticipant.findMany({
      where: { sorteoId: sorteo.id, weekday, slotId },
      include: { student: { select: { name: true } } },
    }),
    prisma.sorteoTurno.findUnique({ where: { sorteoId_weekday_slotId: { sorteoId: sorteo.id, weekday, slotId } } }),
  ]);

  const vote = winningAmount(
    sorteo.defaultAmount,
    sorteo.amountOptions,
    turnoParticipants.map((p) => p.amountVote)
  );

  let giveTo: StudentSorteoData["giveTo"] = null;
  let giverThread: SorteoMessageDTO[] = [];
  let receiverThread: SorteoMessageDTO[] = [];
  let hasSecretSanta = false;
  if (me && drawnTurno) {
    const receiver = me.giveToId ? turnoParticipants.find((p) => p.id === me.giveToId) : undefined;
    giveTo = receiver ? { name: receiver.student.name, hint: receiver.hint } : "missing";
    const santa = turnoParticipants.find((p) => p.giveToId === me.id);
    hasSecretSanta = !!santa;
    const [asGiver, asReceiver] = await Promise.all([
      receiver
        ? prisma.sorteoMessage.findMany({
            where: { giverId: me.id, receiverId: receiver.id },
            orderBy: { createdAt: "asc" },
          })
        : [],
      santa
        ? prisma.sorteoMessage.findMany({
            where: { giverId: santa.id, receiverId: me.id },
            orderBy: { createdAt: "asc" },
          })
        : [],
    ]);
    giverThread = asGiver.map((m) => ({
      id: m.id,
      mine: m.fromGiver,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    }));
    receiverThread = asReceiver.map((m) => ({
      id: m.id,
      mine: !m.fromGiver,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  return {
    year: sorteo.year,
    giftType: isGiftType(sorteo.giftType) ? sorteo.giftType : "cualquiera",
    deliveryDeadline: sorteo.deliveryDate,
    turnoDeliveryDate: turnoDeliveryDate(sorteo.deliveryDate, weekday, holidays),
    signupDeadline: sorteo.signupDeadline,
    signupOpen: signupIsOpen(sorteo.signupDeadline, todayISO()),
    turnoLabel: turnoLabel(slots, weekday, slotId),
    moved: !!me && (me.weekday !== student.defaultWeekday || me.slotId !== student.defaultSlotId),
    enrolled: !!me,
    participantCount: turnoParticipants.length,
    defaultAmount: sorteo.defaultAmount,
    choices: vote.counts,
    myVote: me?.amountVote ?? null,
    amount: drawnTurno?.amount ?? vote.amount,
    hint: me?.hint ?? "",
    drawn: !!drawnTurno,
    giveTo,
    giverThread,
    receiverThread,
    hasSecretSanta,
  };
}

export type AdminSorteoTurno = {
  weekday: number;
  slotId: string;
  key: string;
  label: string;
  drawn: boolean;
  /** El sorteo quedó roto (alguien se borró de la app después de sortear): hay que re-sortear. */
  broken: boolean;
  amount: number;
  /** Día de entrega de este turno (su última clase hasta la fecha límite). */
  deliveryDate: string | null;
  choices: { amount: number; votes: number }[];
  participants: { id: string; name: string; moved: boolean; fromLabel: string | null }[];
};

export type AdminSorteoData = {
  year: number;
  sorteo: {
    active: boolean;
    defaultAmount: number;
    amountOptions: number[];
    signupDeadline: string | null;
    deliveryDate: string | null;
    giftType: GiftType;
    reminderSentAt: string | null;
  } | null;
  signupOpen: boolean;
  turnos: AdminSorteoTurno[];
  /** Todos los turnos del taller, para poder mover a alguien. */
  allTurnos: { key: string; weekday: number; slotId: string; label: string }[];
  totalParticipants: number;
};

/** Panel de la profe principal. A propósito NO incluye quién le regala a quién. */
export async function loadAdminSorteo(): Promise<AdminSorteoData> {
  const year = sorteoYear();
  const [sorteo, slots, holidays] = await Promise.all([
    prisma.sorteo.findUnique({
      where: { year },
      include: {
        participants: { include: { student: { select: { name: true, defaultWeekday: true, defaultSlotId: true } } } },
        turnos: true,
      },
    }),
    prisma.slot.findMany({ orderBy: { order: "asc" } }),
    holidaySet(),
  ]);

  const allTurnos = slots
    .flatMap((s) => s.weekdays.map((weekday) => ({ weekday, slotId: s.id, start: s.start })))
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))
    .map((t) => ({
      key: turnoKey(t.weekday, t.slotId),
      weekday: t.weekday,
      slotId: t.slotId,
      label: turnoLabel(slots, t.weekday, t.slotId),
    }));

  if (!sorteo) {
    return { year, sorteo: null, signupOpen: false, turnos: [], allTurnos, totalParticipants: 0 };
  }

  const groups = new Map<string, typeof sorteo.participants>();
  for (const p of sorteo.participants) {
    const key = turnoKey(p.weekday, p.slotId);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  // Un turno sorteado sin participantes (se fueron todos) también se muestra, para poder limpiarlo.
  for (const t of sorteo.turnos) {
    const key = turnoKey(t.weekday, t.slotId);
    if (!groups.has(key)) groups.set(key, []);
  }

  const order = (key: string) => {
    const i = allTurnos.findIndex((t) => t.key === key);
    return i === -1 ? Infinity : i;
  };

  const turnos: AdminSorteoTurno[] = Array.from(groups.entries())
    .sort(([a], [b]) => order(a) - order(b))
    .map(([key, ps]) => {
      const [wd, ...rest] = key.split("_");
      const weekday = Number(wd);
      const slotId = rest.join("_");
      const drawnTurno = sorteo.turnos.find((t) => t.weekday === weekday && t.slotId === slotId);
      const ids = new Set(ps.map((p) => p.id));
      const broken =
        !!drawnTurno && (ps.length < 2 || ps.some((p) => !p.giveToId || !ids.has(p.giveToId)));
      const vote = winningAmount(sorteo.defaultAmount, sorteo.amountOptions, ps.map((p) => p.amountVote));
      return {
        weekday,
        slotId,
        key,
        label: turnoLabel(slots, weekday, slotId),
        drawn: !!drawnTurno,
        broken,
        amount: drawnTurno?.amount ?? vote.amount,
        deliveryDate: turnoDeliveryDate(sorteo.deliveryDate, weekday, holidays),
        choices: vote.counts,
        participants: ps
          .map((p) => {
            const moved = p.weekday !== p.student.defaultWeekday || p.slotId !== p.student.defaultSlotId;
            return {
              id: p.id,
              name: p.student.name,
              moved,
              fromLabel: moved ? turnoLabel(slots, p.student.defaultWeekday, p.student.defaultSlotId) : null,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });

  return {
    year,
    sorteo: {
      active: sorteo.active,
      defaultAmount: sorteo.defaultAmount,
      amountOptions: amountChoices(sorteo.defaultAmount, sorteo.amountOptions).filter(
        (n) => n !== sorteo.defaultAmount
      ),
      signupDeadline: sorteo.signupDeadline,
      deliveryDate: sorteo.deliveryDate,
      giftType: isGiftType(sorteo.giftType) ? sorteo.giftType : "cualquiera",
      reminderSentAt: sorteo.reminderSentAt?.toISOString() ?? null,
    },
    signupOpen: signupIsOpen(sorteo.signupDeadline, todayISO()),
    turnos,
    allTurnos,
    totalParticipants: sorteo.participants.length,
  };
}

/** Recordatorio de la entrega a quienes ya tienen a quién regalarle.
 *  - Sin `deliveringOn` (botón de la profe): a todos los turnos sorteados.
 *  - Con `deliveringOn` (cron diario): solo a los turnos que entregan ese día, o sea, el día antes
 *    de su clase de entrega. Como el cron corre una vez por día, cada turno lo recibe una sola vez. */
export async function sendSorteoReminder(sorteoId: string, deliveringOn?: string) {
  const sorteo = await prisma.sorteo.findUnique({ where: { id: sorteoId } });
  if (!sorteo) return 0;
  const [participants, holidays] = await Promise.all([
    prisma.sorteoParticipant.findMany({
      where: { sorteoId, giveToId: { not: null } },
      select: { studentId: true, weekday: true },
    }),
    holidaySet(),
  ]);
  const targets = deliveringOn
    ? participants.filter((p) => turnoDeliveryDate(sorteo.deliveryDate, p.weekday, holidays) === deliveringOn)
    : participants;
  if (!deliveringOn) {
    await prisma.sorteo.update({ where: { id: sorteoId }, data: { reminderSentAt: new Date() } });
  }
  await notifyStudents(
    targets.map((p) => p.studentId),
    {
      title: deliveringOn ? "🎁 ¡Mañana es el amigo invisible!" : "🎁 ¡No te olvides del regalo!",
      body: deliveringOn
        ? "Mañana en tu clase es la entrega de regalos. ¡No te olvides el tuyo!"
        : "Entrá a la app para ver cuándo entrega tu turno, el tope y las pistas.",
    }
  );
  return targets.length;
}
