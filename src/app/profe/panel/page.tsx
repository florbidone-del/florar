import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";
import { loadAdminBundle } from "@/lib/views/admin";
import { AdminApp } from "@/components/admin/AdminApp";
import { requireMainProfe } from "@/lib/authz";
import { loadAdminSorteo } from "@/lib/sorteo";

export default async function AdminPanelPage() {
  const session = await requireAdmin();
  if (!session) redirect("/profe");

  const [bundle, mainProfe] = await Promise.all([loadAdminBundle(session.username), requireMainProfe()]);
  // El sorteo de amigo invisible lo maneja solo la profe principal.
  const sorteo = mainProfe ? await loadAdminSorteo() : null;

  return <AdminApp bundle={bundle} session={session} sorteo={sorteo} />;
}
