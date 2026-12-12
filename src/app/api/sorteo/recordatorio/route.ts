import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { addDays, todayISO } from "@/lib/domain";
import { sendSorteoReminder, sorteoYear } from "@/lib/sorteo";

// Lo llama el cron diario de Vercel (ver vercel.json). Cada turno entrega en su última clase hasta
// la fecha límite; a los turnos que entregan mañana se les manda el recordatorio. Vercel firma la
// llamada con CRON_SECRET; sin esa variable configurada, no hace nada.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const sorteo = await prisma.sorteo.findUnique({ where: { year: sorteoYear() } });
  const tomorrow = addDays(todayISO(), 1);
  if (!sorteo || !sorteo.active || !sorteo.deliveryDate || sorteo.deliveryDate < tomorrow) {
    return NextResponse.json({ sent: 0 });
  }
  const sent = await sendSorteoReminder(sorteo.id, tomorrow);
  return NextResponse.json({ sent });
}
