"use server";

import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireStudent } from "@/lib/session";
import { requireMainProfe } from "@/lib/authz";
import { todayISO } from "@/lib/domain";
import { notifyStudents } from "@/lib/push";
import { sendSorteoReminder, sorteoYear } from "@/lib/sorteo";
import { amountChoices, drawCycle, isGiftType, signupIsOpen, winningAmount } from "@/lib/sorteoLogic";
import type { ActionResult } from "@/lib/actions/auth";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_HINT = 300;
const MAX_MESSAGE = 1000;

function push(studentIds: string[] | "all", payload: { title: string; body: string }) {
  if (studentIds !== "all" && studentIds.length === 0) return;
  // after(): el push sale después de responderle a quien hizo la acción, sin hacerla esperar.
  after(() => notifyStudents(studentIds, payload).catch(() => {}));
}

async function currentSorteo() {
  return prisma.sorteo.findUnique({ where: { year: sorteoYear() } });
}

async function isTurnoDrawn(sorteoId: string, weekday: number, slotId: string) {
  const t = await prisma.sorteoTurno.findUnique({
    where: { sorteoId_weekday_slotId: { sorteoId, weekday, slotId } },
  });
  return !!t;
}

/** Deshace el sorteo de un turno: borra resultados y mensajes de esas parejas. */
async function clearTurnoDraw(sorteoId: string, weekday: number, slotId: string) {
  const ids = (
    await prisma.sorteoParticipant.findMany({ where: { sorteoId, weekday, slotId }, select: { id: true } })
  ).map((p) => p.id);
  await prisma.$transaction([
    prisma.sorteoMessage.deleteMany({ where: { OR: [{ giverId: { in: ids } }, { receiverId: { in: ids } }] } }),
    prisma.sorteoParticipant.updateMany({ where: { id: { in: ids } }, data: { giveToId: null } }),
    prisma.sorteoTurno.deleteMany({ where: { sorteoId, weekday, slotId } }),
  ]);
}

// ------------------------------------------------------------------------------------------------
// Profe principal

export async function saveSorteoConfigAction(input: {
  active: boolean;
  defaultAmount: number;
  amountOptions: number[];
  signupDeadline: string | null;
  deliveryDate: string | null;
  giftType: string;
}): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const defaultAmount = Math.round(Number(input.defaultAmount));
  if (!Number.isInteger(defaultAmount) || defaultAmount <= 0) return { error: "Poné un monto válido." };
  const amountOptions = amountChoices(defaultAmount, input.amountOptions).filter((n) => n !== defaultAmount);
  if (amountOptions.length > 6) return { error: "Poné como mucho 6 alternativas de monto." };
  const signupDeadline = input.signupDeadline && ISO_DATE.test(input.signupDeadline) ? input.signupDeadline : null;
  const deliveryDate = input.deliveryDate && ISO_DATE.test(input.deliveryDate) ? input.deliveryDate : null;
  if (signupDeadline && deliveryDate && deliveryDate < signupDeadline) {
    return { error: "La entrega tiene que ser después del cierre de inscripción." };
  }
  if (!isGiftType(input.giftType)) return { error: "Tipo de regalo inválido." };

  const year = sorteoYear();
  const before = await prisma.sorteo.findUnique({ where: { year } });
  const data = { active: input.active, defaultAmount, amountOptions, signupDeadline, deliveryDate, giftType: input.giftType };
  const saved = await prisma.sorteo.upsert({
    where: { year },
    create: { year, ...data },
    // Si cambia la fecha de entrega, el recordatorio se vuelve a poder mandar.
    update: { ...data, ...(before?.deliveryDate !== deliveryDate ? { reminderSentAt: null } : {}) },
  });

  // La primera vez que se activa, se avisa a todo el taller.
  if (saved.active && !saved.announcedAt) {
    await prisma.sorteo.update({ where: { id: saved.id }, data: { announcedAt: new Date() } });
    push("all", {
      title: "🎁 ¡Se viene el amigo invisible!",
      body: "Entrá a la app, pestaña Amigo invisible, y anotate para el sorteo de tu turno.",
    });
  }
  return { ok: true };
}

export async function drawTurnoAction(input: { weekday: number; slotId: string }): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const sorteo = await currentSorteo();
  if (!sorteo) return { error: "Primero guardá la configuración del sorteo." };

  const participants = await prisma.sorteoParticipant.findMany({
    where: { sorteoId: sorteo.id, weekday: input.weekday, slotId: input.slotId },
  });
  if (participants.length < 2) {
    return { error: "Hacen falta al menos 2 personas en el turno. Podés pasar a alguien de otro turno." };
  }

  const { amount } = winningAmount(sorteo.defaultAmount, sorteo.amountOptions, participants.map((p) => p.amountVote));
  const pairs = drawCycle(participants.map((p) => p.id));
  const ids = participants.map((p) => p.id);
  const wasDrawn = await isTurnoDrawn(sorteo.id, input.weekday, input.slotId);

  await prisma.$transaction([
    prisma.sorteoMessage.deleteMany({ where: { OR: [{ giverId: { in: ids } }, { receiverId: { in: ids } }] } }),
    ...Array.from(pairs.entries()).map(([giver, receiver]) =>
      prisma.sorteoParticipant.update({ where: { id: giver }, data: { giveToId: receiver } })
    ),
    prisma.sorteoTurno.upsert({
      where: { sorteoId_weekday_slotId: { sorteoId: sorteo.id, weekday: input.weekday, slotId: input.slotId } },
      create: { sorteoId: sorteo.id, weekday: input.weekday, slotId: input.slotId, amount },
      update: { amount, drawnAt: new Date() },
    }),
  ]);

  push(
    participants.map((p) => p.studentId),
    wasDrawn
      ? { title: "🎁 Se volvió a sortear tu turno", body: "Cambió tu amigo invisible: entrá a ver a quién le regalás ahora." }
      : { title: "🎁 ¡Ya salió el sorteo!", body: "Entrá a la app para ver a quién le regalás." }
  );
  return { ok: true };
}

export async function undoTurnoAction(input: { weekday: number; slotId: string }): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const sorteo = await currentSorteo();
  if (!sorteo) return { error: "No hay sorteo." };
  await clearTurnoDraw(sorteo.id, input.weekday, input.slotId);
  return { ok: true };
}

/** Pasa a alguien a otro turno solo para el sorteo. Si alguno de los dos turnos ya estaba
 *  sorteado, se deshace (hay que volver a sortearlo). */
export async function moveParticipantAction(input: {
  participantId: string;
  weekday: number;
  slotId: string;
}): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const p = await prisma.sorteoParticipant.findUnique({ where: { id: input.participantId } });
  if (!p) return { error: "No se encontró a esa persona." };
  const slot = await prisma.slot.findUnique({ where: { id: input.slotId } });
  if (!slot || !slot.weekdays.includes(input.weekday)) return { error: "Ese turno no existe." };
  if (p.weekday === input.weekday && p.slotId === input.slotId) return { ok: true };

  await clearTurnoDraw(p.sorteoId, p.weekday, p.slotId);
  await clearTurnoDraw(p.sorteoId, input.weekday, input.slotId);
  await prisma.sorteoParticipant.update({
    where: { id: p.id },
    data: { weekday: input.weekday, slotId: input.slotId },
  });
  return { ok: true };
}

export async function removeParticipantAction(participantId: string): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const p = await prisma.sorteoParticipant.findUnique({ where: { id: participantId } });
  if (!p) return { ok: true };
  await clearTurnoDraw(p.sorteoId, p.weekday, p.slotId);
  await prisma.sorteoParticipant.delete({ where: { id: p.id } });
  return { ok: true };
}

export async function sendSorteoReminderAction(): Promise<ActionResult> {
  if (!(await requireMainProfe())) return { error: "No autorizado." };
  const sorteo = await currentSorteo();
  if (!sorteo) return { error: "No hay sorteo." };
  const count = await sendSorteoReminder(sorteo.id);
  if (count === 0) return { error: "Todavía no hay ningún turno sorteado." };
  return { ok: true };
}

// ------------------------------------------------------------------------------------------------
// Estudiantes

/** Sorteo activo + participación del/de la estudiante logueado/a. */
async function studentContext() {
  const session = await requireStudent();
  if (!session) return null;
  const sorteo = await currentSorteo();
  if (!sorteo || !sorteo.active) return null;
  const me = await prisma.sorteoParticipant.findUnique({
    where: { sorteoId_studentId: { sorteoId: sorteo.id, studentId: session.studentId } },
  });
  return { studentId: session.studentId, sorteo, me };
}

export async function joinSorteoAction(): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx) return { error: "El sorteo no está activo." };
  if (ctx.me) return { ok: true };
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) return { error: "Ya cerró la inscripción." };
  const student = await prisma.student.findUnique({ where: { id: ctx.studentId } });
  if (!student) return { error: "No autorizado." };
  if (await isTurnoDrawn(ctx.sorteo.id, student.defaultWeekday, student.defaultSlotId)) {
    return { error: "El sorteo de tu turno ya se hizo. Hablá con la profe si querés sumarte." };
  }
  await prisma.sorteoParticipant.create({
    data: {
      sorteoId: ctx.sorteo.id,
      studentId: student.id,
      weekday: student.defaultWeekday,
      slotId: student.defaultSlotId,
    },
  });
  return { ok: true };
}

export async function leaveSorteoAction(): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { ok: true };
  if (await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId)) {
    return { error: "Tu turno ya se sorteó. Si no podés participar, avisale a la profe." };
  }
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) {
    return { error: "Ya cerró la inscripción. Si no podés participar, avisale a la profe." };
  }
  await prisma.sorteoParticipant.delete({ where: { id: ctx.me.id } });
  return { ok: true };
}

export async function voteAmountAction(amount: number | null): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "Primero anotate al sorteo." };
  if (await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId)) {
    return { error: "Tu turno ya se sorteó: el monto quedó fijo." };
  }
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) return { error: "Ya cerró la votación." };
  if (amount !== null && !amountChoices(ctx.sorteo.defaultAmount, ctx.sorteo.amountOptions).includes(amount)) {
    return { error: "Ese monto no está entre las opciones." };
  }
  await prisma.sorteoParticipant.update({ where: { id: ctx.me.id }, data: { amountVote: amount } });
  return { ok: true };
}

export async function saveSorteoHintAction(hint: string): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "Primero anotate al sorteo." };
  const clean = hint.trim();
  if (clean.length > MAX_HINT) return { error: `Las pistas pueden tener hasta ${MAX_HINT} caracteres.` };
  await prisma.sorteoParticipant.update({ where: { id: ctx.me.id }, data: { hint: clean || null } });
  return { ok: true };
}

/** role "giver": le escribo (anónimo/a) a quien le regalo. role "receiver": le contesto a mi
 *  amigo invisible, sin saber quién es. */
export async function sendSorteoMessageAction(input: { role: "giver" | "receiver"; body: string }): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "No estás en el sorteo." };
  const body = input.body.trim();
  if (!body) return { error: "Escribí un mensaje." };
  if (body.length > MAX_MESSAGE) return { error: "El mensaje es demasiado largo." };
  if (!(await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId))) {
    return { error: "Tu turno todavía no se sorteó." };
  }

  const other =
    input.role === "giver"
      ? ctx.me.giveToId
        ? await prisma.sorteoParticipant.findUnique({ where: { id: ctx.me.giveToId } })
        : null
      : await prisma.sorteoParticipant.findFirst({ where: { sorteoId: ctx.sorteo.id, giveToId: ctx.me.id } });
  if (!other) return { error: "No se encontró a la otra persona." };

  await prisma.sorteoMessage.create({
    data: {
      giverId: input.role === "giver" ? ctx.me.id : other.id,
      receiverId: input.role === "giver" ? other.id : ctx.me.id,
      fromGiver: input.role === "giver",
      body,
    },
  });

  if (input.role === "giver") {
    push([other.studentId], { title: "🤫 Tu amigo invisible te escribió", body });
  } else {
    const me = await prisma.student.findUnique({ where: { id: ctx.studentId }, select: { name: true } });
    push([other.studentId], { title: `🎁 ${me?.name ?? "Tu persona"} te respondió`, body });
  }
  return { ok: true };
}
