"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { logoutAction, dismissAdminTutorialAction } from "@/lib/actions/auth";
import { markSeenAction } from "@/lib/actions/notifications";
import { capitalize } from "@/lib/domain";
import type { AdminBundle } from "@/lib/views/admin";
import type { AdminSession } from "@/lib/session";
import { WeekTab } from "@/components/admin/WeekTab";
import { StudentsTab } from "@/components/admin/StudentsTab";
import { ReceiptsTab } from "@/components/admin/ReceiptsTab";
import { HolidaysTab } from "@/components/admin/HolidaysTab";
import { ActivitiesTab } from "@/components/admin/ActivitiesTab";
import { AnnouncementsTab } from "@/components/admin/AnnouncementsTab";
import { BlogTab } from "@/components/admin/BlogTab";
import { StudentPostsTab } from "@/components/admin/StudentPostsTab";
import { ChatTab } from "@/components/admin/ChatTab";
import { ConfigTab } from "@/components/admin/ConfigTab";
import { ProfesTab } from "@/components/admin/ProfesTab";
import { SorteoAdminTab } from "@/components/admin/SorteoAdminTab";
import { ProfeSorteoTab } from "@/components/admin/ProfeSorteoTab";
import type { AdminSorteoData, ProfeSorteoData } from "@/lib/sorteo";
import { TabsScroller } from "@/components/shared/TabsScroller";
import { OnboardingTour, type TourStep } from "@/components/shared/OnboardingTour";
import { useBackToClose } from "@/lib/useBackToClose";
import { usePullToRefresh } from "@/lib/usePullToRefresh";
import { useSwipeTabs } from "@/lib/useSwipeTabs";
import { useTabSlideDirection } from "@/lib/useTabSlideDirection";
import { ChatIcon, GearIcon } from "@/components/shared/Icons";
import { PullToRefreshIndicator } from "@/components/shared/PullToRefreshIndicator";

function ownerTourSteps(): TourStep[] {
  return [
    {
      title: "¡Bienvenida/o!",
      body: (
        <p className="muted">
          Esta cuenta de dueño/a solo gestiona el equipo docente — no ve turnos, estudiantes ni cuotas.
        </p>
      ),
    },
    {
      title: "Pestaña Profes",
      focus: "profes",
      body: (
        <p className="muted">
          Acá creás las cuentas de profe, les reseteás la contraseña si hace falta, y marcás cuál es la
          profe &quot;principal&quot; (la única que puede tocar turnos por profe y reglas/cuota en su
          panel). Para dar clase, cada profe entra con su propia cuenta.
        </p>
      ),
    },
  ];
}

function profeTourSteps(isMainProfe: boolean): TourStep[] {
  return [
    { title: "¡Bienvenida/o!", body: <p className="muted">Un repaso rápido de las pestañas, en el orden en que las vas viendo en pantalla. Se puede saltear.</p> },
    {
      title: "Semana",
      focus: "semana",
      body: (
        <p className="muted">
          Ocupación de cada turno en la semana. Tocá un turno para ver quién está anotado y, si hace
          falta, asignar una suplencia solo para ese día.
        </p>
      ),
    },
    {
      title: "Estudiantes",
      focus: "alumnos",
      body: (
        <p className="muted">
          Alta y baja de estudiantes, marcar la cuota como pagada, y ahí mismo aparecen las novedades de
          cambios de turno y los pedidos de restablecer PIN.
        </p>
      ),
    },
    ...(isMainProfe
      ? [
          {
            title: "Comprobantes",
            focus: "comprobantes",
            body: (
              <p className="muted">
                Cuando un/a estudiante paga por transferencia y sube el comprobante, aparece acá. Mientras
                lo revisás tiene acceso provisorio; al aprobarlo queda registrado el pago.
              </p>
            ),
          },
        ]
      : []),
    {
      title: "Avisos",
      focus: "avisos",
      body: (
        <p className="muted">
          Publicá avisos para los estudiantes y tocá un día del calendario para cancelar esa clase (por
          feriado o cualquier otro motivo).
        </p>
      ),
    },
    {
      title: "Actividades",
      focus: "actividades",
      body: (
        <p className="muted">
          Desde la florcita de arriba (al lado del chat) entrás a Actividades, CeramiBlog y Bitácoras.
          Acá marcás actividades especiales en el calendario de todos los estudiantes, con fechas y material.
        </p>
      ),
    },
    {
      title: "CeramiBlog",
      focus: "blog",
      body: (
        <p className="muted">
          Compartí links, fotos de piezas o técnicas e ideas — queda en una pestaña propia para los
          estudiantes, separado de los avisos urgentes.
        </p>
      ),
    },
    {
      title: "Bitácoras",
      focus: "bitacoras",
      body: (
        <p className="muted">
          Lo que van subiendo los/las estudiantes a su bitácora personal. Desde el menú de cada
          publicación podés hacerla pública, destacarla en el CeramiBlog, o borrarla.
        </p>
      ),
    },
    {
      title: "Chat",
      focus: "chat",
      body: isMainProfe ? (
        <p className="muted">
          Un chat por turno entre esos estudiantes y su profe. Como sos la profe principal, podés ver y
          participar en el de cualquier turno.
        </p>
      ) : (
        <p className="muted">Un chat con los estudiantes de tu turno — no ven los de otros turnos.</p>
      ),
    },
    {
      title: "Configuración",
      focus: "config",
      body: isMainProfe ? (
        <p className="muted">
          La Info del Taller (el texto fijo que ven los/las estudiantes), los turnos y, como sos la profe
          principal, también podés asignar qué profe da cada turno y ajustar las reglas y la cuota del taller.
        </p>
      ) : (
        <p className="muted">
          Acá ves la Info del Taller y los turnos. La asignación de profes por turno y las reglas/cuota las maneja la profe
          principal.
        </p>
      ),
    },
  ];
}

const TAB_LABELS: Record<string, string> = {
  semana: "Semana",
  alumnos: "Estudiantes",
  comprobantes: "Comprobantes",
  chat: "Chat",
  actividades: "Actividades",
  avisos: "Avisos",
  blog: "CeramiBlog",
  bitacoras: "Bitácoras",
  config: "Configuración",
  profes: "Profes",
  sorteo: "Amigo invisible",
};

export function AdminApp({
  bundle,
  session,
  sorteo,
  profeSorteo,
}: {
  bundle: AdminBundle;
  session: AdminSession;
  sorteo: AdminSorteoData | null;
  profeSorteo: ProfeSorteoData | null;
}) {
  const router = useRouter();
  const isOwner = session.role === "owner";
  const isMainProfe = bundle.admins.find((a) => a.username === session.username)?.isMainProfe ?? false;
  const tabs = isOwner
    ? ["profes"]
    : isMainProfe
      ? ["semana", "alumnos", "comprobantes", "avisos"]
      : ["semana", "alumnos", "avisos"];
  const pendingReceipts = bundle.receipts.filter((r) => r.status === "pending").length;
  const [tab, setTab] = useState(tabs[0]);
  const tutorialSeen = bundle.admins.find((a) => a.username === session.username)?.tutorialSeen ?? false;
  const [showTour, setShowTour] = useState(!tutorialSeen);
  const [tourFocus, setTourFocus] = useState<string | undefined>();
  const [isRefreshing, startRefresh] = useTransition();
  const pullDistance = usePullToRefresh(() => startRefresh(() => router.refresh()));
  const [seenOverride, setSeenOverride] = useState<{ avisos?: boolean; blog?: boolean }>({});
  // El chat es por turno (la principal ve varios), así que su "visto" se lleva turno por turno en
  // vez de con un único override — lo marca ChatTab cuando la profe abre/selecciona cada uno.
  const [chatSeenOverride, setChatSeenOverride] = useState<Record<string, true>>({});
  const chatUnreadByTurno: Record<string, boolean> = Object.fromEntries(
    Object.entries(bundle.chatUnreadByTurno).map(([k, v]) => [k, v && !chatSeenOverride[k]])
  );
  const unread = {
    avisos: bundle.unread.avisos && !seenOverride.avisos,
    chat: Object.values(chatUnreadByTurno).some(Boolean),
    blog: bundle.unread.blog && !seenOverride.blog,
  };

  function openTab(t: string) {
    setTab(t);
    if (t === "avisos" && unread.avisos) {
      setSeenOverride((o) => ({ ...o, avisos: true }));
      markSeenAction("avisos");
    }
    if (t === "blog" && unread.blog) {
      setSeenOverride((o) => ({ ...o, blog: true }));
      markSeenAction("blog");
    }
  }

  useSwipeTabs(tabs, tab, openTab, isOwner);
  const slideDir = useTabSlideDirection(tabs, tab);

  // "Atrás" en el celular vuelve a la pestaña inicial en vez de salir de la app.
  useBackToClose(() => setTab(tabs[0]), tab !== tabs[0]);

  async function logout() {
    await logoutAction();
    router.push("/");
    router.refresh();
  }

  async function finishTour() {
    setShowTour(false);
    setTourFocus(undefined);
    await dismissAdminTutorialAction();
  }

  // Resalta el contenido de la pestaña que el tour está describiendo (no la pestañita de arriba:
  // ahí se veía feo y se salía de la pantalla al hacer scroll horizontal de las pestañas).
  useEffect(() => {
    if (!tourFocus) return;
    const id = setTimeout(() => {
      const el = document.getElementById(tourFocus);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
      el?.classList.add("tour-highlight");
    }, 50);
    return () => {
      clearTimeout(id);
      document.getElementById(tourFocus)?.classList.remove("tour-highlight");
    };
  }, [tourFocus, tab]);

  return (
    <>
      <PullToRefreshIndicator pullDistance={pullDistance} refreshing={isRefreshing} />
      <div className="topbar">
        <div>
          <h1>Panel</h1>
          <div className="sub">
            {capitalize(session.username)}
            <span className="badge-role">{isOwner ? "dueño/a" : "profe"}</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {!isOwner && (
            <>
              <CommunityMenu current={tab} blogUnread={unread.blog} onOpen={openTab} showSorteo={!!sorteo || !!profeSorteo} />
              <button
                type="button"
                className={`icon-button solid ${tab === "chat" ? "active" : ""} ${unread.chat ? "has-unread" : ""}`}
                onClick={() => openTab("chat")}
                aria-label="Chat"
                title="Chat"
              >
                <ChatIcon />
                {unread.chat && <span className="unread-dot" />}
              </button>
              <button
                type="button"
                className={`icon-button solid ${tab === "config" ? "active" : ""}`}
                onClick={() => setTab("config")}
                aria-label="Configuración"
                title="Configuración"
              >
                <GearIcon />
              </button>
            </>
          )}
          <button className="ghost" onClick={logout}>
            salir
          </button>
        </div>
      </div>
      {isOwner && (
        <p className="muted" style={{ marginBottom: 14 }}>
          Esta cuenta solo gestiona las cuentas del equipo docente. Para dar clase, entrá con una cuenta
          de profe.
        </p>
      )}
      <TabsScroller>
        {tabs.map((t) => {
          const isUnread = (t === "avisos" && unread.avisos) || (t === "blog" && unread.blog);
          return (
            <div
              key={t}
              className={`tab ${t === tab ? "active" : ""} ${isUnread ? "has-unread" : ""}`}
              onClick={() => openTab(t)}
            >
              {TAB_LABELS[t]}
              {t === "comprobantes" && pendingReceipts > 0 && <span className="tab-count">{pendingReceipts}</span>}
              {isUnread && <span className="unread-dot" />}
            </div>
          );
        })}
      </TabsScroller>
      <div key={tab} id={tab} className={`tab-panel-enter-${slideDir}`}>
        {isOwner && tab === "profes" && <ProfesTab admins={bundle.admins} me={session.username} />}
        {!isOwner && tab === "semana" && <WeekTab bundle={bundle} isMainProfe={isMainProfe} />}
        {!isOwner && tab === "alumnos" && (
          <StudentsTab bundle={bundle} me={session.username} isMainProfe={isMainProfe} />
        )}
        {!isOwner && isMainProfe && tab === "comprobantes" && <ReceiptsTab receipts={bundle.receipts} />}
        {!isOwner && tab === "chat" && (
          <ChatTab
            bundle={bundle}
            myUsername={session.username}
            isMainProfe={isMainProfe}
            chatUnreadByTurno={chatUnreadByTurno}
            onMarkTurnoSeen={(key) => setChatSeenOverride((o) => ({ ...o, [key]: true }))}
          />
        )}
        {!isOwner && tab === "actividades" && <ActivitiesTab activities={bundle.snapshot.activities} />}
        {!isOwner && tab === "avisos" && (
          <>
            <AnnouncementsTab
              announcements={bundle.announcements}
              bundle={bundle}
              myUsername={session.username}
              isMainProfe={isMainProfe}
            />
            <HolidaysTab holidays={bundle.snapshot.holidays} bundle={bundle} isMainProfe={isMainProfe} />
          </>
        )}
        {!isOwner && tab === "blog" && <BlogTab posts={bundle.blogPosts} />}
        {!isOwner && tab === "bitacoras" && <StudentPostsTab posts={bundle.studentPosts} />}
        {!isOwner && tab === "sorteo" && (
          <>
            {sorteo && <SorteoAdminTab data={sorteo} />}
            {profeSorteo && <ProfeSorteoTab data={profeSorteo} />}
          </>
        )}
        {!isOwner && tab === "config" && (
          <ConfigTab bundle={bundle} isMainProfe={isMainProfe} myUsername={session.username} />
        )}
      </div>
      {showTour && (
        <OnboardingTour
          steps={isOwner ? ownerTourSteps() : profeTourSteps(isMainProfe)}
          onFinish={finishTour}
          onStepChange={(step) => {
            setTourFocus(step.focus);
            if (step.focus) setTab(step.focus);
          }}
        />
      )}
    </>
  );
}

/** Secciones de "comunidad" que no entran como pestañas: se abren desde la florcita del header. */
const COMMUNITY_TABS = [
  { id: "bitacoras", label: "Bitácoras" },
  { id: "blog", label: "CeramiBlog" },
  { id: "actividades", label: "Actividades" },
];
const SORTEO_TAB = { id: "sorteo", label: "Amigo invisible 🎁" };

function CommunityMenu({
  current,
  blogUnread,
  onOpen,
  showSorteo,
}: {
  current: string;
  blogUnread: boolean;
  onOpen: (tab: string) => void;
  showSorteo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = showSorteo ? [...COMMUNITY_TABS, SORTEO_TAB] : COMMUNITY_TABS;
  const active = items.some((t) => t.id === current);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent | TouchEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("touchstart", onClickOutside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("touchstart", onClickOutside);
    };
  }, [open]);

  return (
    <div className="post-menu" ref={ref}>
      <button
        type="button"
        className={`icon-button flower-button ${active ? "active" : ""} ${blogUnread ? "has-unread" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-label="Bitácoras, CeramiBlog y Actividades"
        aria-expanded={open}
        title="Bitácoras, CeramiBlog y Actividades"
      >
        <img src="/florar-mark.png" alt="" />
        {blogUnread && <span className="unread-dot" />}
      </button>
      {open && (
        <div className="post-menu-panel community-menu-panel">
          {items.map((t) => (
            <button
              type="button"
              key={t.id}
              className={`post-menu-item ${t.id === current ? "selected" : ""}`}
              onClick={() => {
                setOpen(false);
                onOpen(t.id);
              }}
            >
              {t.label}
              {t.id === "blog" && blogUnread && <span className="menu-unread-dot" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
