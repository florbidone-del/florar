"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtLong, money } from "@/lib/domain";
import { GIFT_TYPE_LABELS, parseAmountList } from "@/lib/sorteoLogic";
import type { SorteoMessageDTO, StudentSorteoData } from "@/lib/sorteo";
import { AutoTextarea } from "@/components/shared/AutoTextarea";
import {
  joinSorteoAction,
  leaveSorteoAction,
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
  const [proposal, setProposal] = useState("");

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
  // Sin alternativas ni propuestas, no hay nada que votar: solo se muestra el monto de la profe.
  const onlyProfeAmount = data.choices.length === 1 && data.choices[0].votes === 0;
  const proposedAmount = parseAmountList(proposal)[0] ?? null;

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

          <label style={{ marginTop: 12 }}>Tope del regalo</label>
          {onlyProfeAmount ? (
            <p className="hint" style={{ marginTop: 0 }}>
              La profe propuso {money(data.defaultAmount)}. Si te parece bien, no tenés que hacer nada. Si
              preferís otro monto, proponelo abajo y tu turno lo vota.
            </p>
          ) : (
            <>
              <p className="hint" style={{ marginTop: 0 }}>
                Tocá el monto que prefieras. Gana el más votado del turno; si nadie vota o hay empate, queda
                el de la profe ({money(data.defaultAmount)}).
              </p>
              <div className="chip-row">
                {data.choices.map((c) => (
                  <button
                    type="button"
                    key={c.amount}
                    className={`chip ${data.myVote === c.amount ? "selected" : ""}`}
                    disabled={pending || !canChange}
                    onClick={() => run(() => voteAmountAction(data.myVote === c.amount ? null : c.amount))}
                  >
                    {money(c.amount)}
                    {c.amount === data.defaultAmount && " (profe)"} · {c.votes} {c.votes === 1 ? "voto" : "votos"}
                  </button>
                ))}
              </div>
            </>
          )}

          {canChange && (
            <div className="chat-input-row" style={{ marginTop: 4, marginBottom: 14 }}>
              <input
                inputMode="numeric"
                placeholder="Proponer otro monto, ej: 12000"
                value={proposal}
                onChange={(e) => setProposal(e.target.value)}
              />
              <button
                className="ghost"
                disabled={pending || !proposedAmount}
                onClick={async () => {
                  if (proposedAmount && (await run(() => voteAmountAction(proposedAmount)))) setProposal("");
                }}
              >
                Proponer
              </button>
            </div>
          )}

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
                <div className="sorteo-name">{data.giveTo.name}</div>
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
              role="giver"
            />
          )}

          {data.hasSecretSanta && (
            <SorteoThread
              title="Tu amigo invisible"
              subtitle="Acá te puede escribir quien te regala. Contestale sin saber quién es."
              messages={data.receiverThread}
              otherName="Tu amigo invisible"
              myName="Vos"
              role="receiver"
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

function SorteoThread({
  title,
  subtitle,
  messages,
  otherName,
  myName,
  role,
}: {
  title: string;
  subtitle: string;
  messages: SorteoMessageDTO[];
  otherName: string;
  myName: string;
  role: "giver" | "receiver";
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!body.trim()) return;
    setSending(true);
    setError(null);
    const res = await sendSorteoMessageAction({ role, body });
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
