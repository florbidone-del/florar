import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";
import { loadAdminBundle } from "@/lib/views/admin";
import { AdminApp } from "@/components/admin/AdminApp";
import { requireMainProfe } from "@/lib/authz";
import { loadAdminSorteo, loadProfeSorteo } from "@/lib/sorteo";

export default async function AdminPanelPage() {
  const session = await requireAdmin();
  if (!session) redirect("/profe");

  const [bundle, mainProfe] = await Promise.all([loadAdminBundle(session.username), requireMainProfe()]);
  // El sorteo de amigo invisible lo maneja solo la profe principal.
  // Participar (regalar y recibir) lo puede hacer cualquier profe, cuando el sorteo está activo.
  const [sorteo, profeSorteo] = await Promise.all([
    mainProfe ? loadAdminSorteo() : null,
    session.role === "profe" ? loadProfeSorteo(session.username) : null,
  ]);

  return <AdminApp bundle={bundle} session={session} sorteo={sorteo} profeSorteo={profeSorteo} />;
}
