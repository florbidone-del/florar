"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtLong, money } from "@/lib/domain";
import { GIFT_TYPE_LABELS } from "@/lib/sorteoLogic";
import type { ProfeSorteoData, ProfeSorteoTurno } from "@/lib/sorteo";
import { AutoTextarea } from "@/components/shared/AutoTextarea";
import { AmountVote, SorteoThread } from "@/components/student/SorteoTab";
import {
  profeJoinSorteoAction,
  profeLeaveSorteoAction,
  profeProposeAmountAction,
  profeSaveSorteoHintAction,
  profeSendSorteoMessageAction,
  profeVoteAmountAction,
} from "@/lib/actions/sorteo";

type Result = { error?: string } | { ok: true };
type Run = (fn: () => Promise<Result>) => Promise<boolean>;

/** La profe como participante del amigo invisible: se anota en los turnos que quiera y en cada
 *  uno regala y recibe como una persona más. */
export function ProfeSorteoTab({ data }: { data: ProfeSorteoData }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(data.hint);
  const [hintSaved, setHintSaved] = useState(false);

  const run: Run = async (fn) => {
    setPending(true);
    setError(null);
    const res = await fn();
    setPending(false);
    if ("error" in res && res.error) {
      setError(res.error);
      return false;
    }
    router.refresh();
    return true;
  };

  const joined = data.turnos.filter((t) => t.participantId);
  const others = data.turnos.filter((t) => !t.participantId);

  return (
    <div id="profe-sorteo-section" style={{ marginTop: 14 }}>
      <div className="card sorteo-hero">
        <h3>🎁 Participá vos también</h3>
        <p className="muted" style={{ marginTop: 4 }}>
          Sumate al sorteo de los turnos que quieras. En cada uno regalás y recibís como una persona más
          del turno (si te anotás en 3 turnos, hacés 3 regalos).
        </p>
        <div className="sorteo-facts">
          <div>
            <span>Tipo de regalo</span>
            <strong>{GIFT_TYPE_LABELS[data.giftType]}</strong>
          </div>
          {data.signupDeadline && (
            <div>
              <span>Inscripción hasta</span>
              <strong>{fmtLong(data.signupDeadline)}</strong>
            </div>
          )}
          {data.deliveryDeadline && (
            <div>
              <span>Entregar hasta</span>
              <strong>{fmtLong(data.deliveryDeadline)}</strong>
              <em>cada turno entrega en su última clase hasta esa fecha</em>
            </div>
          )}
        </div>
      </div>

      {error && <p className="err">{error}</p>}

      {joined.map((t) => (
        <JoinedTurno key={t.key} turno={t} signupOpen={data.signupOpen} defaultAmount={data.defaultAmount} pending={pending} run={run} />
      ))}

      {joined.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>Tus pistas</h3>
          <p className="hint" style={{ marginTop: 0 }}>
            Algo que te guste o no, para que tu amigo invisible acierte. Son las mismas en todos tus turnos y
            solo las ve quien te regala.
          </p>
          <AutoTextarea
            rows={2}
            maxLength={300}
            placeholder="Ej: me encantan los colores tierra, no tomo café, colecciono macetitas…"
            value={hint}
            onChange={(e) => {
              setHint(e.target.value);
              setHintSaved(false);
            }}
          />
          <button
            className="ghost block"
            style={{ marginTop: 8 }}
            disabled={pending || hint.trim() === data.hint.trim()}
            onClick={async () => {
              if (await run(() => profeSaveSorteoHintAction(hint))) setHintSaved(true);
            }}
          >
            {hintSaved ? "¡Guardado!" : "Guardar pistas"}
          </button>
        </div>
      )}

      {others.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>{joined.length > 0 ? "Sumarte a otro turno" : "¿En qué turnos querés participar?"}</h3>
          {!data.signupOpen && <p className="muted">La inscripción ya cerró.</p>}
          {others.map((t) => (
            <div className="sorteo-person" key={t.key}>
              <div>
                <div>
                  {t.label}
                  {t.mine && <strong> · tu turno</strong>}
                </div>
                <div className="hint" style={{ marginTop: 0 }}>
                  {t.drawn
                    ? "Ya se sorteó"
                    : t.participantCount === 1
                      ? "1 persona anotada"
                      : `${t.participantCount} personas anotadas`}
                </div>
              </div>
              <button
                className="ghost small"
                disabled={pending || t.drawn || !data.signupOpen}
                onClick={() => run(() => profeJoinSorteoAction({ weekday: t.weekday, slotId: t.slotId }))}
              >
                Sumarme
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function JoinedTurno({
  turno: t,
  signupOpen,
  defaultAmount,
  pending,
  run,
}: {
  turno: ProfeSorteoTurno;
  signupOpen: boolean;
  defaultAmount: number;
  pending: boolean;
  run: Run;
}) {
  const id = t.participantId!;
  const canChange = signupOpen && !t.drawn;

  return (
    <>
      <div className="card" style={{ marginTop: 14 }}>
        <h3 style={{ margin: 0 }}>{t.label}</h3>
        <p className="muted" style={{ marginTop: 4 }}>
          Tope: <strong>{money(t.amount)}</strong>
          {t.deliveryDate && <> · entrega el {fmtLong(t.deliveryDate)}</>}
          {t.drawn
            ? " · quedó fijo con el sorteo"
            : ` · ${t.participantCount === 1 ? "por ahora sos la única persona anotada" : `${t.participantCount} personas anotadas`}`}
        </p>

        {!t.drawn && (
          <>
            <AmountVote
              choices={t.choices}
              myVote={t.myVote}
              myProposal={t.myProposal}
              defaultAmount={defaultAmount}
              disabled={pending || !canChange}
              onVote={(amount) => run(() => profeVoteAmountAction(id, amount))}
              onPropose={(amount) => run(() => profeProposeAmountAction(id, amount))}
            />
            {canChange && (
              <button className="ghost small" disabled={pending} onClick={() => run(() => profeLeaveSorteoAction(id))}>
                Me bajo de este turno
              </button>
            )}
          </>
        )}

        {t.drawn &&
          (t.giveTo === "missing" || !t.giveTo ? (
            <p className="muted">
              La persona que te había tocado ya no está en el sorteo: hay que volver a sortear este turno.
            </p>
          ) : (
            <div className="sorteo-result">
              <p className="muted" style={{ margin: 0 }}>Te tocó regalarle a</p>
              <div className="sorteo-name">
                {t.giveTo.name}
                {t.giveTo.isProfe && " (profe)"}
              </div>
              <div className="sorteo-hint-box">
                <strong>Sus pistas</strong>
                <p style={{ margin: "4px 0 0" }}>{t.giveTo.hint || "Todavía no escribió pistas. ¡Preguntale abajo!"}</p>
              </div>
              <p className="hint">Shhh 🤫 — no se lo cuentes a nadie.</p>
            </div>
          ))}
      </div>

      {t.drawn && t.giveTo && t.giveTo !== "missing" && (
        <SorteoThread
          title={`Preguntale algo a ${t.giveTo.name}`}
          subtitle="Le llega como “tu amigo invisible”: no sabe que sos vos."
          messages={t.giverThread}
          otherName={t.giveTo.name}
          myName="Vos (anónimo/a)"
          onSend={(body) => profeSendSorteoMessageAction(id, { role: "giver", body })}
        />
      )}
      {t.drawn && t.hasSecretSanta && (
        <SorteoThread
          title={`Tu amigo invisible de ${t.label}`}
          subtitle="Acá te puede escribir quien te regala. Contestale sin saber quién es."
          messages={t.receiverThread}
          otherName="Tu amigo invisible"
          myName="Vos"
          onSend={(body) => profeSendSorteoMessageAction(id, { role: "receiver", body })}
        />
      )}
    </>
  );
}
