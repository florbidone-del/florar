"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtLong, money } from "@/lib/domain";
import { GIFT_TYPE_LABELS, parseAmountList, type GiftType } from "@/lib/sorteoLogic";
import type { AdminSorteoData, AdminSorteoTurno } from "@/lib/sorteo";
import {
  drawTurnoAction,
  moveParticipantAction,
  removeParticipantAction,
  saveSorteoConfigAction,
  sendSorteoReminderAction,
  undoTurnoAction,
} from "@/lib/actions/sorteo";

type Result = { error?: string } | { ok: true };

/** Sorteo de amigo invisible: solo lo maneja la profe principal. A propósito no muestra quién le
 *  regala a quién (ni los mensajes): eso queda entre los/las estudiantes. */
export function SorteoAdminTab({ data }: { data: AdminSorteoData }) {
  const router = useRouter();
  const s = data.sorteo;
  const [active, setActive] = useState(s?.active ?? false);
  const [defaultAmount, setDefaultAmount] = useState(String(s?.defaultAmount ?? 15000));
  const [options, setOptions] = useState(s ? s.amountOptions.join(", ") : "10000, 20000");
  const [signupDeadline, setSignupDeadline] = useState(s?.signupDeadline ?? "");
  const [deliveryDate, setDeliveryDate] = useState(s?.deliveryDate ?? "");
  const [giftType, setGiftType] = useState<GiftType>(s?.giftType ?? "cualquiera");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ error?: string; ok?: string; where: "config" | "turnos" } | null>(null);

  async function run(fn: () => Promise<Result>, okText?: string, where: "config" | "turnos" = "turnos") {
    setPending(true);
    setMessage(null);
    const res = await fn();
    setPending(false);
    if ("error" in res && res.error) {
      setMessage({ error: res.error, where });
      return;
    }
    if (okText) setMessage({ ok: okText, where });
    router.refresh();
  }

  function save() {
    return run(
      () =>
        saveSorteoConfigAction({
          active,
          defaultAmount: parseAmountList(defaultAmount)[0] ?? 0,
          amountOptions: parseAmountList(options),
          signupDeadline: signupDeadline || null,
          deliveryDate: deliveryDate || null,
          giftType,
        }),
      "Configuración guardada.",
      "config"
    );
  }

  const lonely = data.turnos.filter((t) => t.participants.length === 1);

  return (
    <>
      <div className="card">
        <h3>🎁 Amigo invisible {data.year}</h3>
        <p className="muted">
          Cada estudiante se anota desde su app y se sortea por turno. Las profes también se pueden
          sumar a los turnos que quieran, más abajo en esta pestaña. El tope lo votan entre los del
          turno; si nadie vota o hay empate, queda el tuyo. Vos no ves quién le regala a quién.
        </p>

        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14 }}>
          <input type="checkbox" style={{ width: "auto" }} checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span style={{ marginTop: 0 }}>Sorteo activo (los/las estudiantes ven la pestaña)</span>
        </label>
        {!s?.active && (
          <p className="hint">La primera vez que lo activás, a todo el taller le llega un aviso.</p>
        )}

        <div className="row">
          <div>
            <label>Tope sugerido</label>
            <input inputMode="numeric" value={defaultAmount} onChange={(e) => setDefaultAmount(e.target.value)} />
          </div>
          <div>
            <label>Otras opciones para votar</label>
            <input placeholder="10000, 20000" value={options} onChange={(e) => setOptions(e.target.value)} />
          </div>
        </div>
        <p className="hint">
          Separá las opciones con comas (puede quedar vacío). Además, cada persona anotada puede proponer
          un monto para su turno y se vota junto con estos.
        </p>

        <div className="row">
          <div>
            <label>Inscripción hasta</label>
            <input type="date" value={signupDeadline} onChange={(e) => setSignupDeadline(e.target.value)} />
          </div>
          <div>
            <label>Fecha límite de entrega</label>
            <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
          </div>
        </div>
        <p className="hint">
          Pasada la inscripción ya no se pueden anotar, bajar ni votar. Cada turno entrega en su última clase
          hasta la fecha límite (salteando feriados), y el día antes les llega un recordatorio.
        </p>

        <label>Tipo de regalo</label>
        <select value={giftType} onChange={(e) => setGiftType(e.target.value as GiftType)}>
          {(Object.keys(GIFT_TYPE_LABELS) as GiftType[]).map((g) => (
            <option key={g} value={g}>
              {GIFT_TYPE_LABELS[g]}
            </option>
          ))}
        </select>

        <button className="primary block" style={{ marginTop: 14 }} disabled={pending} onClick={save}>
          Guardar
        </button>
        {message?.where === "config" && message.error && <p className="err">{message.error}</p>}
        {message?.where === "config" && message.ok && <p className="hint">{message.ok}</p>}
      </div>

      {s && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>Anotados por turno</h3>
          <p className="muted">
            {data.totalParticipants === 0
              ? "Todavía no se anotó nadie."
              : `${data.totalParticipants} ${data.totalParticipants === 1 ? "persona anotada" : "personas anotadas"} en total.`}
            {data.signupOpen
              ? s.signupDeadline
                ? ` La inscripción sigue abierta hasta el ${fmtLong(s.signupDeadline)}.`
                : " La inscripción sigue abierta."
              : " La inscripción ya cerró."}
          </p>
          {lonely.length > 0 && (
            <div className="banner" style={{ marginTop: 10 }}>
              <strong>
                {lonely.length === 1 ? "Hay un turno con una sola persona" : `Hay ${lonely.length} turnos con una sola persona`}
              </strong>
              <p style={{ margin: "4px 0 0" }}>
                Pasala a otro turno con el selector que aparece al lado de su nombre (solo cambia para el
                sorteo, no su horario de clases).
              </p>
            </div>
          )}
          {data.turnos.some((t) => t.drawn) && (
            <>
              <button
                className="ghost block"
                style={{ marginTop: 10 }}
                disabled={pending}
                onClick={() => run(sendSorteoReminderAction, "Recordatorio enviado.")}
              >
                Mandar recordatorio ahora
              </button>
              {s.reminderSentAt && (
                <p className="hint">Último recordatorio: {new Date(s.reminderSentAt).toLocaleString("es-AR")}.</p>
              )}
            </>
          )}
          {message?.where === "turnos" && message.error && <p className="err">{message.error}</p>}
          {message?.where === "turnos" && message.ok && <p className="hint">{message.ok}</p>}
        </div>
      )}

      {s &&
        data.turnos.map((t) => (
          <TurnoCard key={t.key} turno={t} allTurnos={data.allTurnos} pending={pending} run={run} />
        ))}
    </>
  );
}

function TurnoCard({
  turno: t,
  allTurnos,
  pending,
  run,
}: {
  turno: AdminSorteoTurno;
  allTurnos: AdminSorteoData["allTurnos"];
  pending: boolean;
  run: (fn: () => Promise<Result>, okText?: string, where?: "config" | "turnos") => Promise<void>;
}) {
  const status = t.broken
    ? { cls: "warn", text: "Volver a sortear" }
    : t.drawn
      ? { cls: "done", text: "Sorteado ✓" }
      : t.participants.length < 2
        ? { cls: "warn", text: t.participants.length === 1 ? "Solo 1 persona" : "Sin anotados" }
        : { cls: "open", text: "Falta sortear" };

  function draw() {
    if (t.drawn && !confirm(`¿Volver a sortear ${t.label}? Les cambia a todos a quién le regalan.`)) return;
    run(() => drawTurnoAction({ weekday: t.weekday, slotId: t.slotId }), `¡Listo! Se sorteó ${t.label}.`);
  }

  function move(participantId: string, name: string, key: string) {
    const target = allTurnos.find((x) => x.key === key);
    if (!target) return;
    const warn = t.drawn ? " Este turno ya estaba sorteado: vas a tener que volver a sortearlo." : "";
    if (!confirm(`¿Pasar a ${name} a ${target.label} para el sorteo?${warn}`)) return;
    run(() => moveParticipantAction({ participantId, weekday: target.weekday, slotId: target.slotId }));
  }

  function remove(participantId: string, name: string) {
    const warn = t.drawn ? " Este turno ya estaba sorteado: vas a tener que volver a sortearlo." : "";
    if (!confirm(`¿Sacar a ${name} del sorteo?${warn}`)) return;
    run(() => removeParticipantAction(participantId));
  }

  return (
    <div className="card sorteo-turno" style={{ marginTop: 14 }}>
      <div className="sorteo-turno-head">
        <div>
          <h3 style={{ margin: 0 }}>{t.label}</h3>
          <div className="muted">
            Tope: <strong>{money(t.amount)}</strong>
            {t.deliveryDate && <> · entrega: {fmtLong(t.deliveryDate)}</>}
            {!t.drawn && t.choices.some((c) => c.votes > 0) && (
              <> · votos: {t.choices.filter((c) => c.votes > 0).map((c) => `${money(c.amount)} (${c.votes})`).join(", ")}</>
            )}
          </div>
        </div>
        <span className={`sorteo-status ${status.cls}`}>{status.text}</span>
      </div>

      <div style={{ marginTop: 8 }}>
        {t.participants.map((p) => (
          <div className="sorteo-person" key={p.id}>
            <div>
              <div>
                {p.name}
                {p.isProfe && <strong> · profe</strong>}
              </div>
              {p.moved && <div className="hint" style={{ marginTop: 0 }}>Su turno de clase: {p.fromLabel}</div>}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {!p.isProfe && (
                <select
                  aria-label={`Pasar a ${p.name} a otro turno`}
                  value=""
                  disabled={pending}
                  onChange={(e) => move(p.id, p.name, e.target.value)}
                >
                  <option value="">Pasar a…</option>
                  {allTurnos
                    .filter((x) => x.key !== t.key)
                    .map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ))}
                </select>
              )}
              <button className="ghost small" disabled={pending} onClick={() => remove(p.id, p.name)}>
                quitar
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="row" style={{ marginTop: 10 }}>
        {t.drawn && (
          <button
            className="ghost block"
            disabled={pending}
            onClick={() => {
              if (confirm(`¿Deshacer el sorteo de ${t.label}? Se borran los resultados y los mensajes.`)) {
                run(() => undoTurnoAction({ weekday: t.weekday, slotId: t.slotId }));
              }
            }}
          >
            Deshacer
          </button>
        )}
        <button className="primary block" disabled={pending || t.participants.length < 2} onClick={draw}>
          {t.drawn ? "Volver a sortear" : "Sortear"}
        </button>
      </div>
      {t.participants.length === 2 && (
        <p className="hint">Con 2 personas se regalan entre sí. Con 3 o más se arma una ronda.</p>
      )}
    </div>
  );
}
