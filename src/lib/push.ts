import "server-only";
import webpush from "web-push";
import { prisma } from "@/lib/prisma";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const SUBJECT = process.env.VAPID_SUBJECT || "mailto:soporte@florar.app";

const configured = !!(PUBLIC_KEY && PRIVATE_KEY);
if (configured) {
  webpush.setVapidDetails(SUBJECT, PUBLIC_KEY!, PRIVATE_KEY!);
}

type PushPayload = { title: string; body: string; url: string };
type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

/** Manda el push a cada suscripción; si el navegador ya la dio de baja (410/404) la borra sola,
 *  así la base no acumula suscripciones muertas. Nunca tira: un push que falla no debe romper la
 *  acción que lo disparó (mandar un mensaje de chat, publicar en el blog, etc). */
async function sendToSubscriptions(subs: Sub[], payload: PushPayload) {
  if (!configured || subs.length === 0) return;
  const stale: string[] = [];
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload)
        );
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) stale.push(sub.id);
      }
    })
  );
  if (stale.length) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: stale } } });
  }
}

/** Avisa por push a todo el resto de gente del turno (estudiantes + profe asignado/a + profe
 *  principal) de que hay un mensaje nuevo en su chat — a quien lo escribió no, obviamente. */
export async function notifyNewChatMessage(input: {
  weekday: number;
  slotId: string;
  authorName: string;
  body: string;
  hasAttachment: boolean;
  excludeStudentId?: string | null;
  excludeAdminUsername?: string | null;
}) {
  if (!configured) return;
  const [students, assignment, mainProfes] = await Promise.all([
    prisma.student.findMany({
      where: {
        defaultWeekday: input.weekday,
        defaultSlotId: input.slotId,
        ...(input.excludeStudentId ? { id: { not: input.excludeStudentId } } : {}),
      },
      select: { id: true },
    }),
    prisma.slotAssignment.findUnique({
      where: { weekday_slotId: { weekday: input.weekday, slotId: input.slotId } },
    }),
    prisma.admin.findMany({ where: { isMainProfe: true }, select: { username: true } }),
  ]);

  const adminUsernames = new Set<string>();
  if (assignment) adminUsernames.add(assignment.profeUsername);
  mainProfes.forEach((p) => adminUsernames.add(p.username));
  if (input.excludeAdminUsername) adminUsernames.delete(input.excludeAdminUsername);

  if (students.length === 0 && adminUsernames.size === 0) return;
  const subs = await prisma.pushSubscription.findMany({
    where: {
      OR: [
        { studentId: { in: students.map((s) => s.id) } },
        { adminUsername: { in: Array.from(adminUsernames) } },
      ],
    },
  });

  await sendToSubscriptions(subs, {
    title: `${input.authorName} escribió en tu chat`,
    body: input.body.trim() || (input.hasAttachment ? "Mandó una imagen." : ""),
    url: "/",
  });
}

/** Avisa por push a todos los estudiantes y al resto de profes de que hay una publicación nueva
 *  en el CeramiBlog (lo ve toda la comunidad del taller, no un turno puntual). */
export async function notifyNewBlogPost(input: {
  authorUsername: string;
  title: string | null;
  body: string;
}) {
  if (!configured) return;
  const [students, admins] = await Promise.all([
    prisma.student.findMany({ select: { id: true } }),
    prisma.admin.findMany({ where: { username: { not: input.authorUsername } }, select: { username: true } }),
  ]);
  if (students.length === 0 && admins.length === 0) return;
  const subs = await prisma.pushSubscription.findMany({
    where: {
      OR: [
        { studentId: { in: students.map((s) => s.id) } },
        { adminUsername: { in: admins.map((a) => a.username) } },
      ],
    },
  });

  await sendToSubscriptions(subs, {
    title: "Nueva publicación en CeramiBlog",
    body: input.title || input.body.trim(),
    url: "/",
  });
}

/** Avisa por push a la(s) profe(s) principal(es) que un/a estudiante subió un comprobante de
 *  transferencia y está esperando revisión. */
export async function notifyReceiptSubmitted(input: {
  studentName: string;
  amount: string;
  isExtraClass: boolean;
}) {
  if (!configured) return;
  const mainProfes = await prisma.admin.findMany({ where: { isMainProfe: true }, select: { username: true } });
  if (mainProfes.length === 0) return;
  const subs = await prisma.pushSubscription.findMany({
    where: { adminUsername: { in: mainProfes.map((p) => p.username) } },
  });
  await sendToSubscriptions(subs, {
    title: "Comprobante para revisar",
    body: input.isExtraClass
      ? `${input.studentName} compró una clase extra y subió el comprobante (${input.amount}).`
      : `${input.studentName} subió un comprobante de ${input.amount}.`,
    url: "/",
  });
}

/** Le avisa por push al/a la estudiante cómo quedó la revisión de su comprobante. */
export async function notifyReceiptReviewed(input: {
  studentId: string;
  approved: boolean;
  reason?: string | null;
  isExtraClass: boolean;
}) {
  if (!configured) return;
  const subs = await prisma.pushSubscription.findMany({ where: { studentId: input.studentId } });
  await sendToSubscriptions(
    subs,
    input.approved
      ? input.isExtraClass
        ? { title: "¡Clase extra confirmada!", body: "Ya podés entrar a la app y elegir el día.", url: "/" }
        : { title: "¡Pago confirmado!", body: "La profe revisó tu comprobante: tu cuota ya está al día.", url: "/" }
      : {
          title: "Revisá tu comprobante",
          body: input.reason
            ? `No se pudo validar tu comprobante: ${input.reason}`
            : "No se pudo validar tu comprobante. Entrá a la app para ver qué pasó.",
          url: "/",
        }
  );
}

/** Push a un grupo puntual de estudiantes (ej. los del sorteo de amigo invisible). Sin lista,
 *  a todos los estudiantes. */
export async function notifyStudents(studentIds: string[] | "all", payload: { title: string; body: string }) {
  if (!configured) return;
  const subs = await prisma.pushSubscription.findMany({
    where: studentIds === "all" ? { studentId: { not: null } } : { studentId: { in: studentIds } },
  });
  await sendToSubscriptions(subs, { ...payload, url: "/" });
}

/** Push a un grupo puntual de estudiantes y profes (ej. los anotados a un turno del amigo
 *  invisible, donde puede haber profes). */
export async function notifyPeople(
  people: { studentIds: string[]; adminUsernames: string[] },
  payload: { title: string; body: string }
) {
  if (!configured) return;
  if (people.studentIds.length === 0 && people.adminUsernames.length === 0) return;
  const subs = await prisma.pushSubscription.findMany({
    where: {
      OR: [{ studentId: { in: people.studentIds } }, { adminUsername: { in: people.adminUsernames } }],
    },
  });
  await sendToSubscriptions(subs, { ...payload, url: "/" });
}
