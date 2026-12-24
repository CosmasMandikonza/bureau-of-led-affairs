"use client";

import { useRealtime } from "inngest/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bureau, type Led, PRIMITIVES, type Primitive, STAGES, type Stage, type Stamp } from "@/lib/channel";

const REQUESTS = [
  { key: "polite", text: "I would like the LED on, please.", note: "Polite. Goes to the front of the queue." },
  { key: "plain", text: "LED on.", note: "Curt. Standard queue." },
  { key: "shout", text: "TURN THE LED ON NOW", note: "Shouting. See what happens." },
] as const;

const DESKS: Record<Stage, string> = {
  window: "Intake window",
  clerk: "Clerk",
  stamp: "Rubber stamp",
  departments: "Three departments",
  notary: "Notary",
  cosign: "Co-signature",
  cooling: "Cooling-off",
  letter: "Approval letter",
  switch: "Switch Operator",
  closed: "Closed",
};

type Matter = {
  appId: string;
  citizen: string;
  request: string;
  stage: Stage;
  status: Stamp["status"];
  line: string;
  at: number;
};

function useCitizen() {
  const [me, setMe] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    let id = "";
    try {
      id = localStorage.getItem("bureau-citizen") ?? "";
    } catch {}
    if (!/^[a-z0-9-]{8,40}$/i.test(id)) {
      id = `c-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 8)}`;
      try {
        localStorage.setItem("bureau-citizen", id);
      } catch {}
    }
    let n = 0;
    for (const ch of id) n = (n * 31 + ch.charCodeAt(0)) % 9000;
    setMe({ id, name: `Citizen #${1000 + n}` });
  }, []);
  return me;
}

async function send(body: Record<string, unknown>) {
  await fetch("/api/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {});
}

export default function Bureau() {
  const me = useCitizen();
  const [request, setRequest] = useState<(typeof REQUESTS)[number]["key"]>("polite");
  const [presses, setPresses] = useState(0);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  const { messages, connectionStatus } = useRealtime({
    channel: bureau,
    topics: ["stamp", "led"],
    token: async () => (await fetch("/api/token", { cache: "no-store" })).json(),
    validate: false,
    historyLimit: 600,
    pauseOnHidden: false,
    autoCloseOnTerminal: false,
  });

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const { matters, log, witnessed, led } = useMemo(() => {
    const byId = new Map<string, Matter>();
    const log: Stamp[] = [];
    const witnessed = new Set<Primitive>();
    let led: (Led & { at: number }) | null = null;

    for (const m of messages.all) {
      if (m.kind !== "data") continue;
      if (m.topic === "led") {
        led = { ...(m.data as Led), at: new Date(m.createdAt).getTime() };
        continue;
      }
      const s = m.data as Stamp;
      const prev = s.appId ? byId.get(s.appId) : undefined;
      const closed = prev && prev.status !== "pending";
      // A late objection cannot reopen or overturn a matter that is already closed.
      if (closed && s.status === "withdrawn") continue;
      log.push(s.citizen || !prev ? s : { ...s, citizen: prev.citizen });
      if (s.primitive) witnessed.add(s.primitive);
      if (!s.appId || closed) continue;
      byId.set(s.appId, {
        appId: s.appId,
        citizen: s.citizen || prev?.citizen || "A citizen",
        request: s.request || prev?.request || "",
        stage: s.stage,
        status: s.status === "note" ? "pending" : s.status,
        line: s.line,
        at: s.at,
      });
    }
    return {
      matters: [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 12),
      log: log.reverse().slice(0, 80),
      witnessed,
      led,
    };
  }, [messages.all]);

  // The LED is on only while an authorised three-second window is open.
  const lit = !!led && led.on && now - led.at < 4500;

  const press = useCallback(() => {
    if (!me) return;
    setPresses((n) => {
      const next = n + 1;
      void send({ type: "press", citizenId: me.id, citizen: me.name, request, presses: next });
      return next;
    });
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => setPresses(0), 3500);
  }, [me, request]);

  const act = (type: "cosign" | "object" | "react", m: Matter, extra: Record<string, unknown> = {}) => {
    if (!me) return;
    setDone((d) => ({ ...d, [`${type}:${m.appId}`]: "sent" }));
    void send({ type, appId: m.appId, citizen: me.name, ...extra });
  };

  return (
    <main>
      <header>
        <p className="seal">FORM LED-1 · PUBLIC COUNTER</p>
        <h1>Bureau of LED Affairs</h1>
        <p className="motto">
          We turn on one LED, for three seconds, correctly. Twelve Inngest primitives. No shortcuts.
        </p>
      </header>

      <section className="lamp" aria-live="polite">
        <div className={lit ? "led on" : "led"} role="img" aria-label={lit ? "LED on" : "LED off"} />
        <p className="lampline">
          {lit ? (
            <>
              <b>ON.</b> Authorised for {led?.citizen}. Enjoy responsibly.
            </>
          ) : (
            <>
              <b>OFF.</b> As the law intends, pending paperwork.
            </>
          )}
        </p>
      </section>

      <section className="card">
        <h2>1. State your request</h2>
        <div className="choices">
          {REQUESTS.map((r) => (
            <label key={r.key} className={request === r.key ? "choice picked" : "choice"}>
              <input type="radio" name="request" checked={request === r.key} onChange={() => setRequest(r.key)} />
              <span>
                <b>&ldquo;{r.text}&rdquo;</b>
                <small>{r.note}</small>
              </span>
            </label>
          ))}
        </div>
        <h2>2. Press the button</h2>
        <button className="big" onClick={press} disabled={!me}>
          Request illumination
        </button>
        <p className="hint">
          {presses === 0
            ? `You are ${me?.name ?? "being issued a number"}. Mash it if you like. It will not help.`
            : `Pressed ${presses} time${presses === 1 ? "" : "s"}. The window is waiting for you to finish.`}
        </p>
      </section>

      <section className="card">
        <h2>
          Primitives witnessed <span className="count">{witnessed.size} / 12</span>
        </h2>
        <ul className="badges">
          {PRIMITIVES.map((p) => (
            <li key={p} className={witnessed.has(p) ? "badge lit" : "badge"}>
              {p}
            </li>
          ))}
        </ul>
        <p className="hint">
          One approved LED shows eleven. Choose the shouting option once to see the twelfth: fail fast.
        </p>
      </section>

      <section className="card">
        <h2>Open matters</h2>
        {matters.length === 0 && (
          <p className="hint">
            {connectionStatus === "open"
              ? "The Bureau is open and nobody is asking for anything. Press the button."
              : "Unlocking the front door…"}
          </p>
        )}
        {matters.map((m) => {
          const mine = m.citizen === me?.name;
          const at = STAGES.indexOf(m.stage);
          return (
            <article key={m.appId} className={`matter ${m.status}`}>
              <p className="mhead">
                <b>{m.appId}</b> · {m.citizen}
                {mine ? " (you)" : ""} <span className={`status ${m.status}`}>{m.status}</span>
              </p>
              <p className="req">&ldquo;{m.request}&rdquo;</p>
              <ol className="desks" aria-label="Progress">
                {STAGES.map((s, i) => (
                  <li
                    key={s}
                    title={DESKS[s]}
                    className={i < at ? "past" : i === at ? "here" : ""}
                  />
                ))}
              </ol>
              <p className="where">
                <b>{DESKS[m.stage]}:</b> {m.line}
              </p>
              {m.status === "pending" && m.stage === "cosign" && (
                <button
                  className="small"
                  disabled={!!done[`cosign:${m.appId}`]}
                  onClick={() => act("cosign", m, { self: mine })}
                >
                  {done[`cosign:${m.appId}`]
                    ? "Signature submitted"
                    : mine
                      ? "Co-sign your own application (frowned upon)"
                      : "Co-sign for this citizen"}
                </button>
              )}
              {m.status === "pending" && m.stage === "cooling" && (
                <button
                  className="small danger"
                  disabled={!!done[`object:${m.appId}`]}
                  onClick={() => act("object", m)}
                >
                  {done[`object:${m.appId}`] ? "Objection lodged" : "Object (cancels it mid-sleep)"}
                </button>
              )}
              {m.status === "approved" && mine && !done[`react:${m.appId}`] && (
                <p className="rate">
                  Were you satisfied?{" "}
                  <button className="small" onClick={() => act("react", m, { satisfied: true })}>
                    Yes
                  </button>{" "}
                  <button className="small" onClick={() => act("react", m, { satisfied: false })}>
                    No
                  </button>
                </p>
              )}
              {done[`react:${m.appId}`] && <p className="hint">Feedback scored against the letter you received.</p>}
            </article>
          );
        })}
      </section>

      <section className="card">
        <h2>Public record</h2>
        <ul className="log">
          {log.length === 0 && <li className="hint">Nothing on file.</li>}
          {log.map((s, i) => (
            <li key={`${s.at}-${i}`}>
              {s.primitive && <span className="tag">{s.primitive}</span>}
              <span className="who">{s.appId ? `${s.appId} · ${s.citizen}` : "Bureau notice"}</span>
              <span className="what">{s.line}</span>
            </li>
          ))}
        </ul>
      </section>

      <footer>
        <p>
          One simple thing: an LED turns on for three seconds. Eight Inngest functions, twelve primitives,
          and the live view is Inngest Realtime. No database.
        </p>
        <p>
          <a href="https://github.com/CosmasMandikonza/bureau-of-led-affairs">Source on GitHub</a> · Built for
          12 Days of Workflows by Cosmas Mandikonza, who builds hardware simulations at{" "}
          <a href="https://getbenchtape.com">BenchTape</a> and wanted one LED to be difficult for once.
        </p>
      </footer>
    </main>
  );
}
