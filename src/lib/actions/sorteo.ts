"use server";

import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireStudent } from "@/lib/session";
import { requireMainProfe, requireProfe } from "@/lib/authz";
import { todayISO } from "@/lib/domain";
import { notifyPeople, notifyStudents } from "@/lib/push";
import { participantName, participantPeople, personInclude, sendSorteoReminder, sorteoYear } from "@/lib/sorteo";
import {
  MAX_PROPOSAL,
  amountChoices,
  drawCycle,
  isGiftType,
  signupIsOpen,
  turnoAmountOptions,
  winningAmount,
} from "@/lib/sorteoLogic";
import type { ActionResult } from "@/lib/actions/auth";
import type { Sorteo, SorteoParticipant } from "@prisma/client";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_HINT = 300;
const MAX_MESSAGE = 1000;

// after(): el push sale después de responderle a quien hizo la acción, sin hacerla esperar.
function pushAllStudents(payload: { title: string; body: string }) {
  after(() => notifyStudents("all", payload).catch(() => {}));
}

/** Push a personas anotadas al sorteo (estudiantes o profes). */
function push(
  participants: { studentId: string | null; profeUsername: string | null }[],
  payload: { title: string; body: string }
) {
  if (participants.length === 0) return;
  after(() => notifyPeople(participantPeople(participants), payload).catch(() => {}));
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
    return { error: "La fecha límite de entrega tiene que ser después del cierre de inscripción." };
  }
  if (!isGiftType(input.giftType)) return { error: "Tipo de regalo inválido." };

  const year = sorteoYear();
  const data = { active: input.active, defaultAmount, amountOptions, signupDeadline, deliveryDate, giftType: input.giftType };
  const saved = await prisma.sorteo.upsert({
    where: { year },
    create: { year, ...data },
    update: data,
  });

  // La primera vez que se activa, se avisa a todo el taller.
  if (saved.active && !saved.announcedAt) {
    await prisma.sorteo.update({ where: { id: saved.id }, data: { announcedAt: new Date() } });
    pushAllStudents({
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

  const { amount } = winningAmount(
    sorteo.defaultAmount,
    turnoAmountOptions(sorteo.amountOptions, participants.map((p) => p.amountProposal)),
    participants.map((p) => p.amountVote)
  );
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
    participants,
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
  if (p.profeUsername) return { error: "Las profes eligen sus turnos desde su propia pestaña de Amigo invisible." };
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
  return leave({ sorteo: ctx.sorteo, me: ctx.me });
}

/** Lo común a estudiantes y profes una vez que se sabe quién es la persona anotada. */
type ParticipantCtx = { sorteo: Sorteo; me: SorteoParticipant };

async function vote(ctx: ParticipantCtx, amount: number | null): Promise<ActionResult> {
  if (await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId)) {
    return { error: "Este turno ya se sorteó: el monto quedó fijo." };
  }
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) return { error: "Ya cerró la votación." };
  if (amount !== null) {
    const turno = await prisma.sorteoParticipant.findMany({
      where: { sorteoId: ctx.sorteo.id, weekday: ctx.me.weekday, slotId: ctx.me.slotId },
      select: { amountProposal: true },
    });
    const options = turnoAmountOptions(ctx.sorteo.amountOptions, turno.map((p) => p.amountProposal));
    if (!amountChoices(ctx.sorteo.defaultAmount, options).includes(amount)) {
      return { error: "Ese monto ya no está entre las opciones." };
    }
  }
  await prisma.sorteoParticipant.update({ where: { id: ctx.me.id }, data: { amountVote: amount } });
  return { ok: true };
}

/** Propone un monto para el turno (pasa a ser una opción más para votar, y se vota solo/a).
 *  Con null retira su propuesta. */
async function propose(ctx: ParticipantCtx, amount: number | null): Promise<ActionResult> {
  if (await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId)) {
    return { error: "Este turno ya se sorteó: el monto quedó fijo." };
  }
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) return { error: "Ya cerró la votación." };
  if (amount === null) {
    await prisma.sorteoParticipant.update({
      where: { id: ctx.me.id },
      data: {
        amountProposal: null,
        ...(ctx.me.amountVote === ctx.me.amountProposal ? { amountVote: null } : {}),
      },
    });
    return { ok: true };
  }
  const clean = Math.round(Number(amount));
  if (!Number.isInteger(clean) || clean <= 0) return { error: "Poné un monto válido." };
  if (clean < 1000) return { error: "Poné un monto de al menos $1.000." };
  if (clean > MAX_PROPOSAL) return { error: "Ese monto es demasiado alto." };
  await prisma.sorteoParticipant.update({
    where: { id: ctx.me.id },
    data: { amountProposal: clean, amountVote: clean },
  });
  return { ok: true };
}

async function leave(ctx: ParticipantCtx): Promise<ActionResult> {
  if (await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId)) {
    return { error: "Este turno ya se sorteó. Si no podés participar, avisale a la profe." };
  }
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) {
    return { error: "Ya cerró la inscripción. Si no podés participar, avisale a la profe." };
  }
  await prisma.sorteoParticipant.delete({ where: { id: ctx.me.id } });
  return { ok: true };
}

/** role "giver": le escribo (anónimo/a) a quien le regalo. role "receiver": le contesto a mi
 *  amigo invisible, sin saber quién es. */
async function sendMessage(ctx: ParticipantCtx, input: { role: "giver" | "receiver"; body: string }): Promise<ActionResult> {
  const body = input.body.trim();
  if (!body) return { error: "Escribí un mensaje." };
  if (body.length > MAX_MESSAGE) return { error: "El mensaje es demasiado largo." };
  if (!(await isTurnoDrawn(ctx.sorteo.id, ctx.me.weekday, ctx.me.slotId))) {
    return { error: "Este turno todavía no se sorteó." };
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
    push([other], { title: "🤫 Tu amigo invisible te escribió", body });
  } else {
    const me = await prisma.sorteoParticipant.findUnique({ where: { id: ctx.me.id }, include: personInclude });
    push([other], { title: `🎁 ${me ? participantName(me) : "Tu persona"} te respondió`, body });
  }
  return { ok: true };
}

export async function voteAmountAction(amount: number | null): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "Primero anotate al sorteo." };
  return vote({ sorteo: ctx.sorteo, me: ctx.me }, amount);
}

export async function proposeAmountAction(amount: number | null): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "Primero anotate al sorteo." };
  return propose({ sorteo: ctx.sorteo, me: ctx.me }, amount);
}

export async function saveSorteoHintAction(hint: string): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "Primero anotate al sorteo." };
  const clean = hint.trim();
  if (clean.length > MAX_HINT) return { error: `Las pistas pueden tener hasta ${MAX_HINT} caracteres.` };
  await prisma.sorteoParticipant.update({ where: { id: ctx.me.id }, data: { hint: clean || null } });
  return { ok: true };
}

export async function sendSorteoMessageAction(input: { role: "giver" | "receiver"; body: string }): Promise<ActionResult> {
  const ctx = await studentContext();
  if (!ctx?.me) return { error: "No estás en el sorteo." };
  return sendMessage({ sorteo: ctx.sorteo, me: ctx.me }, input);
}

// ------------------------------------------------------------------------------------------------
// Profes como participantes (cualquier profe, en los turnos que elija)

async function profeContext() {
  const session = await requireProfe();
  if (!session) return null;
  const sorteo = await currentSorteo();
  if (!sorteo || !sorteo.active) return null;
  return { username: session.username, sorteo };
}

/** Una inscripción de la profe logueada (nunca la de otra persona). */
async function profeParticipation(participantId: string): Promise<ParticipantCtx | null> {
  const ctx = await profeContext();
  if (!ctx) return null;
  const me = await prisma.sorteoParticipant.findUnique({ where: { id: participantId } });
  if (!me || me.sorteoId !== ctx.sorteo.id || me.profeUsername !== ctx.username) return null;
  return { sorteo: ctx.sorteo, me };
}

export async function profeJoinSorteoAction(input: { weekday: number; slotId: string }): Promise<ActionResult> {
  const ctx = await profeContext();
  if (!ctx) return { error: "El sorteo no está activo." };
  if (!signupIsOpen(ctx.sorteo.signupDeadline, todayISO())) return { error: "Ya cerró la inscripción." };
  const slot = await prisma.slot.findUnique({ where: { id: input.slotId } });
  if (!slot || !slot.weekdays.includes(input.weekday)) return { error: "Ese turno no existe." };
  if (await isTurnoDrawn(ctx.sorteo.id, input.weekday, input.slotId)) {
    return { error: "Ese turno ya se sorteó. Para sumarte, deshacé el sorteo de ese turno y volvé a sortearlo." };
  }
  const mine = await prisma.sorteoParticipant.findMany({
    where: { sorteoId: ctx.sorteo.id, profeUsername: ctx.username },
  });
  if (mine.some((p) => p.weekday === input.weekday && p.slotId === input.slotId)) return { ok: true };
  await prisma.sorteoParticipant.create({
    data: {
      sorteoId: ctx.sorteo.id,
      profeUsername: ctx.username,
      weekday: input.weekday,
      slotId: input.slotId,
      // Las pistas son las mismas en todos sus turnos.
      hint: mine.find((p) => p.hint)?.hint ?? null,
    },
  });
  return { ok: true };
}

export async function profeLeaveSorteoAction(participantId: string): Promise<ActionResult> {
  const ctx = await profeParticipation(participantId);
  if (!ctx) return { ok: true };
  return leave(ctx);
}

export async function profeVoteAmountAction(participantId: string, amount: number | null): Promise<ActionResult> {
  const ctx = await profeParticipation(participantId);
  if (!ctx) return { error: "No estás anotado/a en ese turno." };
  return vote(ctx, amount);
}

export async function profeProposeAmountAction(participantId: string, amount: number | null): Promise<ActionResult> {
  const ctx = await profeParticipation(participantId);
  if (!ctx) return { error: "No estás anotado/a en ese turno." };
  return propose(ctx, amount);
}

export async function profeSaveSorteoHintAction(hint: string): Promise<ActionResult> {
  const ctx = await profeContext();
  if (!ctx) return { error: "El sorteo no está activo." };
  const clean = hint.trim();
  if (clean.length > MAX_HINT) return { error: `Las pistas pueden tener hasta ${MAX_HINT} caracteres.` };
  await prisma.sorteoParticipant.updateMany({
    where: { sorteoId: ctx.sorteo.id, profeUsername: ctx.username },
    data: { hint: clean || null },
  });
  return { ok: true };
}

export async function profeSendSorteoMessageAction(
  participantId: string,
  input: { role: "giver" | "receiver"; body: string }
): Promise<ActionResult> {
  const ctx = await profeParticipation(participantId);
  if (!ctx) return { error: "No estás anotado/a en ese turno." };
  return sendMessage(ctx, input);
}
