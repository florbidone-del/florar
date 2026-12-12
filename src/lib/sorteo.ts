import "server-only";
import { prisma } from "@/lib/prisma";
import { notifyPeople } from "@/lib/push";
import { DIAS, capitalize, todayISO } from "@/lib/domain";
import {
  amountChoices,
  isGiftType,
  signupIsOpen,
  turnoAmountOptions,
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

/** Lo que hace falta para mostrar el nombre de quien participa (estudiante o profe). */
export const personInclude = {
  student: { select: { name: true } },
  profe: { select: { username: true, displayName: true } },
} as const;

type PersonParticipant = {
  id: string;
  studentId: string | null;
  profeUsername: string | null;
  hint: string | null;
  amountVote: number | null;
  amountProposal: number | null;
  giveToId: string | null;
  student: { name: string } | null;
  profe: { username: string; displayName: string | null } | null;
};

export function participantName(p: Pick<PersonParticipant, "student" | "profe" | "profeUsername">) {
  return p.student?.name ?? p.profe?.displayName ?? p.profe?.username ?? p.profeUsername ?? "Alguien";
}

/** A quién mandarle el push: los anotados pueden ser estudiantes o profes. */
export function participantPeople(ps: { studentId: string | null; profeUsername: string | null }[]) {
  return {
    studentIds: ps.flatMap((p) => (p.studentId ? [p.studentId] : [])),
    adminUsernames: ps.flatMap((p) => (p.profeUsername ? [p.profeUsername] : [])),
  };
}

/** Lo que ve una persona anotada (o por anotarse) en un turno: votación, resultado y mensajes. */
export type SorteoTurnoView = {
  participantCount: number;
  choices: { amount: number; votes: number }[];
  myVote: number | null;
  /** El monto que propuso esta persona para el turno (si propuso uno). */
  myProposal: number | null;
  /** Tope vigente: el fijado al sortear, o el que va ganando la votación si todavía no se sorteó. */
  amount: number;
  drawn: boolean;
  /** A quién le regala. "missing" = se sorteó pero esa persona ya no está (hay que re-sortear). */
  giveTo: { name: string; hint: string | null; isProfe: boolean } | "missing" | null;
  /** Conversación con la persona a la que le regalo (yo soy anónimo/a). */
  giverThread: SorteoMessageDTO[];
  /** Conversación con mi amigo invisible (no sé quién es). */
  receiverThread: SorteoMessageDTO[];
  hasSecretSanta: boolean;
};

type SorteoRow = { defaultAmount: number; amountOptions: number[] };

async function buildTurnoView(
  sorteo: SorteoRow,
  turnoParticipants: PersonParticipant[],
  drawnTurno: { amount: number } | null,
  me: { id: string; amountVote: number | null; amountProposal: number | null; giveToId: string | null } | null
): Promise<SorteoTurnoView> {
  const vote = winningAmount(
    sorteo.defaultAmount,
    turnoAmountOptions(sorteo.amountOptions, turnoParticipants.map((p) => p.amountProposal)),
    turnoParticipants.map((p) => p.amountVote)
  );

  let giveTo: SorteoTurnoView["giveTo"] = null;
  let giverThread: SorteoMessageDTO[] = [];
  let receiverThread: SorteoMessageDTO[] = [];
  let hasSecretSanta = false;
  if (me && drawnTurno) {
    const receiver = me.giveToId ? turnoParticipants.find((p) => p.id === me.giveToId) : undefined;
    giveTo = receiver
      ? { name: participantName(receiver), hint: receiver.hint, isProfe: !!receiver.profeUsername }
      : "missing";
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
    participantCount: turnoParticipants.length,
    choices: vote.counts,
    myVote: me?.amountVote ?? null,
    myProposal: me?.amountProposal ?? null,
    amount: drawnTurno?.amount ?? vote.amount,
    drawn: !!drawnTurno,
    giveTo,
    giverThread,
    receiverThread,
    hasSecretSanta,
  };
}

type SorteoInfo = {
  year: number;
  giftType: GiftType;
  /** Fecha límite general de entrega que puso la profe. */
  deliveryDeadline: string | null;
  signupDeadline: string | null;
  signupOpen: boolean;
  defaultAmount: number;
};

function sorteoInfo(sorteo: {
  year: number;
  giftType: string;
  deliveryDate: string | null;
  signupDeadline: string | null;
  defaultAmount: number;
}): SorteoInfo {
  return {
    year: sorteo.year,
    giftType: isGiftType(sorteo.giftType) ? sorteo.giftType : "cualquiera",
    deliveryDeadline: sorteo.deliveryDate,
    signupDeadline: sorteo.signupDeadline,
    signupOpen: signupIsOpen(sorteo.signupDeadline, todayISO()),
    defaultAmount: sorteo.defaultAmount,
  };
}

export type StudentSorteoData = SorteoInfo &
  SorteoTurnoView & {
    /** Turno en el que participa (o participaría, si todavía no se anotó). */
    turnoLabel: string;
    /** La profe lo/la pasó a otro turno solo para el sorteo. */
    moved: boolean;
    enrolled: boolean;
    hint: string;
    /** Día en que entrega su turno: su última clase hasta la fecha límite (sin feriados). */
    turnoDeliveryDate: string | null;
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
    prisma.sorteoParticipant.findMany({ where: { sorteoId: sorteo.id, weekday, slotId }, include: personInclude }),
    prisma.sorteoTurno.findUnique({ where: { sorteoId_weekday_slotId: { sorteoId: sorteo.id, weekday, slotId } } }),
  ]);

  return {
    ...sorteoInfo(sorteo),
    ...(await buildTurnoView(sorteo, turnoParticipants, drawnTurno, me)),
    turnoLabel: turnoLabel(slots, weekday, slotId),
    moved: !!me && (me.weekday !== student.defaultWeekday || me.slotId !== student.defaultSlotId),
    enrolled: !!me,
    hint: me?.hint ?? "",
    turnoDeliveryDate: turnoDeliveryDate(sorteo.deliveryDate, weekday, holidays),
  };
}

export type ProfeSorteoTurno = SorteoTurnoView & {
  key: string;
  weekday: number;
  slotId: string;
  label: string;
  /** Es uno de los turnos que da esta profe. */
  mine: boolean;
  /** Su inscripción en este turno; null si no está anotada. */
  participantId: string | null;
  /** Día de entrega de este turno (su última clase hasta la fecha límite). */
  deliveryDate: string | null;
};

export type ProfeSorteoData = SorteoInfo & {
  /** Las pistas son las mismas para todos los turnos en los que se anota. */
  hint: string;
  turnos: ProfeSorteoTurno[];
};

/** Lo que ve una profe para participar ella misma del amigo invisible: puede anotarse en
 *  cualquier turno (primero aparecen los suyos). Null si no hay sorteo activo. */
export async function loadProfeSorteo(username: string): Promise<ProfeSorteoData | null> {
  const sorteo = await prisma.sorteo.findUnique({
    where: { year: sorteoYear() },
    include: { participants: { include: personInclude }, turnos: true },
  });
  if (!sorteo || !sorteo.active) return null;

  const [slots, assignments, holidays] = await Promise.all([
    prisma.slot.findMany({ orderBy: { order: "asc" } }),
    prisma.slotAssignment.findMany({ where: { profeUsername: username } }),
    holidaySet(),
  ]);
  const mineKeys = new Set(assignments.map((a) => turnoKey(a.weekday, a.slotId)));

  const turnos = await Promise.all(
    allTurnosOf(slots).map(async (t) => {
      const ps = sorteo.participants.filter((p) => p.weekday === t.weekday && p.slotId === t.slotId);
      const me = ps.find((p) => p.profeUsername === username) ?? null;
      const drawnTurno = sorteo.turnos.find((x) => x.weekday === t.weekday && x.slotId === t.slotId) ?? null;
      return {
        ...(await buildTurnoView(sorteo, ps, drawnTurno, me)),
        key: t.key,
        weekday: t.weekday,
        slotId: t.slotId,
        label: t.label,
        mine: mineKeys.has(t.key),
        participantId: me?.id ?? null,
        deliveryDate: turnoDeliveryDate(sorteo.deliveryDate, t.weekday, holidays),
      };
    })
  );
  turnos.sort((a, b) => Number(b.mine) - Number(a.mine));

  const myHint = sorteo.participants.find((p) => p.profeUsername === username && p.hint)?.hint ?? "";
  return { ...sorteoInfo(sorteo), hint: myHint, turnos };
}

function allTurnosOf(slots: SlotRow[]) {
  return slots
    .flatMap((s) => s.weekdays.map((weekday) => ({ weekday, slotId: s.id, start: s.start })))
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))
    .map((t) => ({
      key: turnoKey(t.weekday, t.slotId),
      weekday: t.weekday,
      slotId: t.slotId,
      label: turnoLabel(slots, t.weekday, t.slotId),
    }));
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
  participants: { id: string; name: string; isProfe: boolean; moved: boolean; fromLabel: string | null }[];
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
        participants: {
          include: {
            student: { select: { name: true, defaultWeekday: true, defaultSlotId: true } },
            profe: { select: { username: true, displayName: true } },
          },
        },
        turnos: true,
      },
    }),
    prisma.slot.findMany({ orderBy: { order: "asc" } }),
    holidaySet(),
  ]);

  const allTurnos = allTurnosOf(slots);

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
      const vote = winningAmount(
        sorteo.defaultAmount,
        turnoAmountOptions(sorteo.amountOptions, ps.map((p) => p.amountProposal)),
        ps.map((p) => p.amountVote)
      );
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
            const st = p.student;
            const moved = !!st && (p.weekday !== st.defaultWeekday || p.slotId !== st.defaultSlotId);
            return {
              id: p.id,
              name: participantName(p),
              isProfe: !!p.profeUsername,
              moved,
              fromLabel: moved && st ? turnoLabel(slots, st.defaultWeekday, st.defaultSlotId) : null,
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
      select: { studentId: true, profeUsername: true, weekday: true },
    }),
    holidaySet(),
  ]);
  const targets = deliveringOn
    ? participants.filter((p) => turnoDeliveryDate(sorteo.deliveryDate, p.weekday, holidays) === deliveringOn)
    : participants;
  if (!deliveringOn) {
    await prisma.sorteo.update({ where: { id: sorteoId }, data: { reminderSentAt: new Date() } });
  }
  await notifyPeople(
    participantPeople(targets),
    {
      title: deliveringOn ? "🎁 ¡Mañana es el amigo invisible!" : "🎁 ¡No te olvides del regalo!",
      body: deliveringOn
        ? "Mañana en tu clase es la entrega de regalos. ¡No te olvides el tuyo!"
        : "Entrá a la app para ver cuándo entrega tu turno, el tope y las pistas.",
    }
  );
  return targets.length;
}
