// End-to-end check against a running app + Inngest Dev Server.
// Files three applications (approved, shouted, objected-to) and asserts all twelve primitives are witnessed.
import { Inngest } from "inngest";
import { subscribe } from "inngest/realtime";

const base = process.env.APP_URL ?? "http://localhost:3000";
const inngest = new Inngest({ id: "bureau-e2e", isDev: true });
const post = (body) =>
  fetch(`${base}/api/event`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const t0 = Date.now();
const seen = new Set();
const outcome = {};
let ledOn = 0;
const acted = new Set();

await subscribe({ app: inngest, channel: "bureau", topics: ["stamp", "led"] }, async (m) => {
  if (m.topic === "led") { if (m.data.on) ledOn++; console.log("  LED", m.data.on ? "ON" : "off"); return; }
  const s = m.data;
  if (s.primitive) seen.add(s.primitive);
  console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)}s [${s.primitive ?? "-"}] ${s.appId} ${s.stage}/${s.status}: ${s.line.slice(0, 110)}`);
  if (s.appId && s.status !== "pending" && s.status !== "note") outcome[s.citizen || s.appId] = s.status;
  const k = `${s.stage}:${s.appId}`;
  if (s.stage === "cosign" && s.status === "pending" && !acted.has(k)) {
    acted.add(k);
    await post({ type: "cosign", appId: s.appId, citizen: "Citizen #9999", self: false });
  }
  if (s.stage === "cooling" && s.citizen === "Citizen #3333" && !acted.has(k)) {
    acted.add(k);
    await post({ type: "object", appId: s.appId, citizen: "Citizen #9999" });
  }
  if (s.status === "approved" && !acted.has(k)) {
    acted.add(k);
    await post({ type: "react", appId: s.appId, satisfied: true });
  }
});

const run = Date.now().toString(36);
for (let i = 1; i <= 5; i++) await post({ type: "press", citizenId: `c-polite-${run}`, citizen: "Citizen #1111", request: "polite", presses: i });
await post({ type: "press", citizenId: `c-shout-${run}`, citizen: "Citizen #2222", request: "shout", presses: 1 });
await post({ type: "press", citizenId: `c-plain-${run}`, citizen: "Citizen #3333", request: "plain", presses: 1 });

const deadline = Date.now() + 90_000;
while (Date.now() < deadline && !(seen.size === 12 && Object.keys(outcome).length >= 3 && ledOn >= 1)) await new Promise((r) => setTimeout(r, 500));

console.log("\nprimitives:", seen.size, [...seen].join(", "));
console.log("outcomes:", outcome, "LED on count:", ledOn);
const ok = seen.size === 12 && ledOn === 1 && Object.values(outcome).sort().join() === "approved,denied,withdrawn";
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
