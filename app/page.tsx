"use client";

import { useRealtime } from "inngest/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bureau, type Led, PRIMITIVES, type Primitive, STAGES, type Stage, type Stamp } from "@/lib/channel";

const REQUESTS = [
  { key: "polite", text: "I would like the LED on, please.", note: "Polite. Goes to the front of the queue." },
  { key: "plain", text: "LED on.", note: "Curt. Standard queue." },
  { key: "shout", text: "TURN THE LED ON NOW", note: "Shouting. See what happens." },
] as const;

const DESKS: Record<Stage, { name: string; uses: string }> = {
  window: { name: "Intake window", uses: "debounce" },
  clerk: { name: "Clerk", uses: "priority · fail fast · concurrency keys" },
  stamp: { name: "Rubber stamp", uses: "durable steps" },
  departments: { name: "Three departments", uses: "fan-out · batching" },
  notary: { name: "Notary", uses: "invoke · throttling" },
  cosign: { name: "Co-signature", uses: "wait for event" },
  cooling: { name: "Cooling-off period", uses: "sleep and cancel" },
  letter: { name: "Approval letter", uses: "agent evals" },
  switch: { name: "Switch Operator", uses: "invoke · concurrency" },
  closed: { name: "Filed away", uses: "" },
};

type Matter = {
  appId: string;
  citizen: string;
  request: string;
  stage: Stage;
  status: Stamp["status"];
  line: string;
  at: number;
  /** The furthest desk the paper reached before it was closed. */
  reached: Stage;
  entries: number;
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
  const mattersRef = useRef<HTMLElement | null>(null);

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
        reached: s.stage === "closed" ? (prev?.reached ?? "window") : s.stage,
        entries: (prev?.entries ?? 0) + 1,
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
      matters: [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 8),
      log: log.reverse().slice(0, 80),
      witnessed,
      led,
    };
  }, [messages.all]);

  // The LED is on only while an authorised three-second window is open.
  const lit = !!led && led.on && now - led.at < 4500;

  // A small bell when the LED comes on. The audio context is created on the first button press.
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    const ctx = audio.current;
    if (!lit || !ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 1318;
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
    } catch {}
  }, [lit]);

  const press = useCallback(() => {
    if (!me) return;
    try {
      audio.current ??= new AudioContext();
    } catch {}
    setPresses((n) => {
      const next = n + 1;
      void send({ type: "press", citizenId: me.id, citizen: me.name, request, presses: next });
      return next;
    });
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      setPresses(0);
      // Once the mashing stops, walk the citizen over to their paperwork.
      mattersRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 3500);
  }, [me, request]);

  // The citizen's checklist: five things worth doing at the Bureau, ticked off as they happen.
  const [maxPresses, setMaxPresses] = useState(0);
  useEffect(() => setMaxPresses((n) => Math.max(n, presses)), [presses]);
  const mineAll = matters.filter((m) => m.citizen === me?.name);
  const tasks = [
    { label: "Get one LED approved", done: mineAll.some((m) => m.status === "approved") },
    { label: "Mash the button five times and see how many applications you get", done: maxPresses >= 5 },
    { label: "Shout at the Bureau", done: mineAll.some((m) => m.status === "denied" && m.request === m.request.toUpperCase()) },
    {
      label: "Object during a cooling-off period and cancel a run mid-sleep",
      done: Object.keys(done).some((k) => k.startsWith("object:")),
    },
    {
      label: "Co-sign for a stranger (bring a friend, or a second device)",
      done: Object.entries(done).some(([k, v]) => k.startsWith("cosign:") && v === "stranger"),
    },
  ];

  const act = (type: "cosign" | "object" | "react", m: Matter, extra: Record<string, unknown> = {}) => {
    if (!me) return;
    const stranger = type === "cosign" && m.citizen !== me.name;
    setDone((d) => ({ ...d, [`${type}:${m.appId}`]: stranger ? "stranger" : "sent" }));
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
        <svg
          className={lit ? "led on" : "led"}
          viewBox="0 0 60 96"
          role="img"
          aria-label={lit ? "LED on" : "LED off"}
        >
          <line x1="23" y1="58" x2="23" y2="96" className="leg" />
          <line x1="37" y1="58" x2="37" y2="86" className="leg" />
          <path d="M12 54 V26 a18 18 0 0 1 36 0 V54 Z" className="dome" />
          <rect x="8" y="52" width="44" height="7" rx="1.5" className="flange" />
          <path d="M20 22 a11 11 0 0 1 9 -9" className="glint" />
        </svg>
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
        <button className="big" onClick={press} disabled={!me || connectionStatus !== "open"}>
          {connectionStatus === "open" ? "Request illumination" : "Unlocking the front door…"}
        </button>
        <p className="hint">
          {presses === 0
            ? `You are ${me?.name ?? "being issued a number"}. Mash it if you like. It will not help.`
            : `Pressed ${presses} time${presses === 1 ? "" : "s"}. The window is waiting for you to finish.`}
        </p>
      </section>

      <section className="card" ref={mattersRef}>
        <h2>Open matters</h2>
        {matters.length === 0 && (
          <p className="hint">
            {connectionStatus === "open"
              ? "The Bureau is open and nobody is asking for anything. Press the button."
              : "Unlocking the front door…"}
          </p>
        )}
        {matters.map((m, idx) => {
          const mine = m.citizen === me?.name;
          return (
            <article key={m.appId} className={`matter ${m.status}`}>
              <p className="mhead">
                <b>{m.appId}</b> · {m.citizen}
                {mine ? " (you)" : ""}
              </p>
              <p className="req">&ldquo;{m.request}&rdquo;</p>
              {m.status !== "pending" && <span className={`rubber ${m.status}`}>{m.status}</span>}
              {idx === 0 ? (
                <ol className="slip" aria-label="Routing slip">
                  {STAGES.slice(0, -1).map((st, i) => {
                    const reached = STAGES.indexOf(m.reached);
                    const state =
                      m.status === "approved" || i < reached
                        ? "done"
                        : i === reached
                          ? m.status === "pending"
                            ? "here"
                            : "stopped"
                          : "todo";
                    return (
                      <li key={st} className={state}>
                        <span className="box">{state === "done" ? "✓" : state === "stopped" ? "✗" : ""}</span>
                        <span className="desk">
                          {DESKS[st].name}
                          <small>{DESKS[st].uses}</small>
                        </span>
                        {state === "done" && <span className="ok">passed</span>}
                        {state === "here" && <span className="now">here</span>}
                        {state === "stopped" && <span className="no">{m.status}</span>}
                      </li>
                    );
                  })}
                </ol>
              ) : null}
              <p className="where">
                <b>{DESKS[m.stage].name}:</b> {m.line}
              </p>
              {m.status === "approved" && idx === 0 && (
                <div className="cert">
                  <p className="certhead">Certificate of Illumination</p>
                  <p>
                    This certifies that <b>{m.citizen}</b> caused one (1) light-emitting diode to be lit for three
                    (3) seconds, case <b>{m.appId}</b>.
                  </p>
                  <p className="tally">
                    Cost to the public: {m.entries} entries in the record, 9 desks, 9 functions, 12 primitives, 3
                    departmental opinions nobody read, 1 co-signature and 0 shortcuts.
                  </p>
                </div>
              )}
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
        <h2>
          Things to try <span className="count">{tasks.filter((t) => t.done).length} / 5</span>
        </h2>
        <ol className="tasks">
          {tasks.map((t) => (
            <li key={t.label} className={t.done ? "done" : ""}>
              <span className="box">{t.done ? "✓" : ""}</span>
              {t.label}
            </li>
          ))}
        </ol>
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
          One approved LED shows eleven. Choose the shouting option once to see the twelfth: fail fast. There is
          also a tea trolley on a cron job, because the brief mentioned one.
        </p>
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
          One simple thing: an LED turns on for three seconds. Nine Inngest functions, twelve primitives,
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
