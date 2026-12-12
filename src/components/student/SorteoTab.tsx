"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtLong, money } from "@/lib/domain";
import { GIFT_TYPE_LABELS } from "@/lib/sorteoLogic";
import type { SorteoMessageDTO, StudentSorteoData } from "@/lib/sorteo";
import { AutoTextarea } from "@/components/shared/AutoTextarea";
import {
  joinSorteoAction,
  leaveSorteoAction,
  proposeAmountAction,
  saveSorteoHintAction,
  sendSorteoMessageAction,
  voteAmountAction,
} from "@/lib/actions/sorteo";

type Result = { error?: string } | { ok: true };

export function SorteoTab({ data }: { data: StudentSorteoData }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(data.hint);
  const [hintSaved, setHintSaved] = useState(false);

  async function run(fn: () => Promise<Result>) {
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
  }

  const canChange = data.signupOpen && !data.drawn;

  return (
    <div id="sorteo-section">
      <div className="card sorteo-hero">
        <h3>🎁 Amigo invisible {data.year}</h3>
        <p className="muted" style={{ marginTop: 4 }}>
          Se sortea entre las personas anotadas de tu turno: <strong>{data.turnoLabel}</strong>
          {data.moved && " (la profe te pasó a este turno solo para el sorteo)"}.
        </p>
        <div className="sorteo-facts">
          <div>
            <span>Tope del regalo</span>
            <strong>{money(data.amount)}</strong>
            {!data.drawn && data.amount !== data.defaultAmount && <em>va ganando la votación</em>}
            {data.drawn && <em>quedó fijo con el sorteo</em>}
          </div>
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
          {data.turnoDeliveryDate ? (
            <div>
              <span>Entrega en tu turno</span>
              <strong>{fmtLong(data.turnoDeliveryDate)}</strong>
              <em>tu última clase hasta el {fmtLong(data.deliveryDeadline!)}</em>
            </div>
          ) : (
            data.deliveryDeadline && (
              <div>
                <span>Entregar hasta</span>
                <strong>{fmtLong(data.deliveryDeadline)}</strong>
              </div>
            )
          )}
        </div>
      </div>

      {error && <p className="err">{error}</p>}

      {!data.enrolled && (
        <div className="card">
          {data.drawn ? (
            <p className="muted">
              El sorteo de tu turno ya se hizo. Si querés sumarte igual, hablá con la profe.
            </p>
          ) : !data.signupOpen ? (
            <p className="muted">La inscripción ya cerró. Si querés sumarte igual, hablá con la profe.</p>
          ) : (
            <>
              <p className="muted">
                {data.participantCount === 0
                  ? "Todavía no se anotó nadie de tu turno. ¡Sé la primera persona!"
                  : `Ya ${data.participantCount === 1 ? "se anotó 1 persona" : `se anotaron ${data.participantCount} personas`} de tu turno.`}
              </p>
              <button className="primary block" disabled={pending} onClick={() => run(joinSorteoAction)}>
                Quiero participar
              </button>
            </>
          )}
        </div>
      )}

      {data.enrolled && !data.drawn && (
        <div className="card">
          <h3>¡Estás anotado/a! 🙌</h3>
          <p className="muted">
            {data.participantCount === 1
              ? "Por ahora sos la única persona anotada de tu turno. Si nadie más se suma, la profe te puede pasar a otro turno."
              : `Son ${data.participantCount} personas anotadas en tu turno.`}{" "}
            Cuando la profe haga el sorteo te llega un aviso.
          </p>

          <AmountVote
            choices={data.choices}
            myVote={data.myVote}
            myProposal={data.myProposal}
            defaultAmount={data.defaultAmount}
            disabled={pending || !canChange}
            onVote={(amount) => run(() => voteAmountAction(amount))}
            onPropose={(amount) => run(() => proposeAmountAction(amount))}
          />

          {canChange && (
            <button className="ghost small" disabled={pending} onClick={() => run(leaveSorteoAction)}>
              Me bajo del sorteo
            </button>
          )}
        </div>
      )}

      {data.enrolled && data.drawn && (
        <>
          <div className="card sorteo-result">
            {data.giveTo === "missing" || !data.giveTo ? (
              <p className="muted">
                La persona que te había tocado ya no está en el sorteo. La profe va a volver a sortear tu
                turno; te llega un aviso.
              </p>
            ) : (
              <>
                <p className="muted" style={{ margin: 0 }}>Te tocó regalarle a</p>
                <div className="sorteo-name">
                  {data.giveTo.name}
                  {data.giveTo.isProfe && " (profe)"}
                </div>
                <p className="muted" style={{ margin: 0 }}>
                  Tope: <strong>{money(data.amount)}</strong> · {GIFT_TYPE_LABELS[data.giftType]}
                </p>
                <div className="sorteo-hint-box">
                  <strong>Sus pistas</strong>
                  <p style={{ margin: "4px 0 0" }}>
                    {data.giveTo.hint || "Todavía no escribió pistas. ¡Preguntale abajo!"}
                  </p>
                </div>
                <p className="hint">Shhh 🤫 — no se lo cuentes a nadie.</p>
              </>
            )}
          </div>

          {data.giveTo && data.giveTo !== "missing" && (
            <SorteoThread
              title={`Preguntale algo a ${data.giveTo.name}`}
              subtitle="Le llega como “tu amigo invisible”: no sabe que sos vos."
              messages={data.giverThread}
              otherName={data.giveTo.name}
              myName="Vos (anónimo/a)"
              onSend={(body) => sendSorteoMessageAction({ role: "giver", body })}
            />
          )}

          {data.hasSecretSanta && (
            <SorteoThread
              title="Tu amigo invisible"
              subtitle="Acá te puede escribir quien te regala. Contestale sin saber quién es."
              messages={data.receiverThread}
              otherName="Tu amigo invisible"
              myName="Vos"
              onSend={(body) => sendSorteoMessageAction({ role: "receiver", body })}
            />
          )}
        </>
      )}
      {data.enrolled && (
        <div className="card">
          <h3>Tus pistas</h3>
          <p className="hint" style={{ marginTop: 0 }}>
            Algo que te guste o no, para que tu amigo invisible acierte. Solo lo ve quien te regala.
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
              if (await run(() => saveSorteoHintAction(hint))) setHintSaved(true);
            }}
          >
            {hintSaved ? "¡Guardado!" : "Guardar pistas"}
          </button>
        </div>
      )}

    </div>
  );
}

/** Votación del tope de un turno: se vota entre el monto de la profe, sus alternativas y los
 *  montos que propone la gente del turno. Cada persona puede proponer uno. */
export function AmountVote({
  choices,
  myVote,
  myProposal,
  defaultAmount,
  disabled,
  onVote,
  onPropose,
}: {
  choices: { amount: number; votes: number }[];
  myVote: number | null;
  myProposal: number | null;
  defaultAmount: number;
  disabled: boolean;
  onVote: (amount: number | null) => Promise<boolean>;
  onPropose: (amount: number | null) => Promise<boolean>;
}) {
  const [proposal, setProposal] = useState("");
  const parsed = Number(proposal.replace(/[^\d]/g, ""));

  return (
    <>
      <label style={{ marginTop: 12 }}>¿Cuánto te parece el tope del regalo?</label>
      {choices.length === 1 ? (
        // Una sola opción no se vota: se muestra como tope, y se puede proponer otro.
        <p className="hint" style={{ marginTop: 0 }}>
          Por ahora el tope es <strong>{money(defaultAmount)}</strong>, el que sugirió la profe. Si querés otro
          monto, proponelo y el turno lo vota.
        </p>
      ) : (
        <>
          <p className="hint" style={{ marginTop: 0 }}>
            Gana el monto más votado del turno. Si ninguno te convence, proponé otro y que se vote. Si nadie
            vota o hay empate, queda el sugerido por la profe ({money(defaultAmount)}).
          </p>
          <div className="chip-row">
            {choices.map((c) => (
              <button
                type="button"
                key={c.amount}
                className={`chip ${myVote === c.amount ? "selected" : ""}`}
                disabled={disabled}
                onClick={() => onVote(myVote === c.amount ? null : c.amount)}
              >
                {money(c.amount)}
                {c.amount === defaultAmount && " (sugerido)"} · {c.votes} {c.votes === 1 ? "voto" : "votos"}
              </button>
            ))}
          </div>
        </>
      )}
      {myProposal !== null ? (
        <p className="hint">
          Propusiste {money(myProposal)}.{" "}
          <button type="button" className="ghost small" disabled={disabled} onClick={() => onPropose(null)}>
            Retirar propuesta
          </button>
        </p>
      ) : (
        !disabled && (
          <div className="chat-input-row" style={{ marginTop: 8 }}>
            <input
              inputMode="numeric"
              placeholder="Proponer otro monto, ej: 12000"
              value={proposal}
              onChange={(e) => setProposal(e.target.value)}
            />
            <button
              type="button"
              className="ghost"
              disabled={!parsed}
              onClick={async () => {
                if (await onPropose(parsed)) setProposal("");
              }}
            >
              Proponer
            </button>
          </div>
        )
      )}
    </>
  );
}

export function SorteoThread({
  title,
  subtitle,
  messages,
  otherName,
  myName,
  onSend,
}: {
  title: string;
  subtitle: string;
  messages: SorteoMessageDTO[];
  otherName: string;
  myName: string;
  onSend: (body: string) => Promise<Result>;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    setError(null);
    const res = await onSend(body);
    setSending(false);
    if ("error" in res && res.error) {
      setError(res.error);
      return;
    }
    setBody("");
    router.refresh();
  }

  return (
    <div className="card chat-card">
      <h3>{title}</h3>
      <p className="hint" style={{ marginTop: 0 }}>{subtitle}</p>
      {messages.length > 0 && (
        <div className="chat-messages">
          {messages.map((m) => (
            <div key={m.id} className={`chat-bubble ${m.mine ? "mine" : ""}`}>
              <div className="chat-author">{m.mine ? myName : otherName}</div>
              <div>{m.body}</div>
            </div>
          ))}
        </div>
      )}
      {error && <p className="err">{error}</p>}
      <div className="chat-input-row">
        <AutoTextarea
          rows={1}
          maxLength={1000}
          placeholder="Escribí un mensaje…"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <button className="primary" disabled={sending || !body.trim()} onClick={send}>
          Enviar
        </button>
      </div>
    </div>
  );
}
