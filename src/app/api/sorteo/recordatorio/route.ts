import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { addDays, todayISO } from "@/lib/domain";
import { sendSorteoReminder, sorteoYear } from "@/lib/sorteo";

// Lo llama el cron diario de Vercel (ver vercel.json). Si mañana es el día de entrega del amigo
// invisible y todavía no se mandó el recordatorio, se lo manda a todos los que ya tienen a quién
// regalarle. Vercel firma la llamada con CRON_SECRET; sin esa variable configurada, no hace nada.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const sorteo = await prisma.sorteo.findUnique({ where: { year: sorteoYear() } });
  const tomorrow = addDays(todayISO(), 1);
  if (!sorteo || !sorteo.active || sorteo.reminderSentAt || sorteo.deliveryDate !== tomorrow) {
    return NextResponse.json({ sent: 0 });
  }
  const sent = await sendSorteoReminder(sorteo.id);
  return NextResponse.json({ sent });
}
