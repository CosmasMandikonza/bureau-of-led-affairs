import { staticSchema } from "inngest";
import { realtime } from "inngest/realtime";

/** The twelve primitives, in lesson order. The page lights one badge per primitive it witnesses. */
export const PRIMITIVES = [
  "durable steps",
  "fail fast",
  "invoke",
  "wait for event",
  "sleep and cancel",
  "concurrency keys",
  "throttling",
  "debounce",
  "fan-out",
  "priority",
  "batching",
  "agent evals",
] as const;
export type Primitive = (typeof PRIMITIVES)[number];

export const STAGES = [
  "window",
  "clerk",
  "stamp",
  "departments",
  "notary",
  "cosign",
  "cooling",
  "letter",
  "switch",
  "closed",
] as const;
export type Stage = (typeof STAGES)[number];

export type Stamp = {
  appId: string; // "" for Bureau-wide notices
  citizen: string;
  request: string;
  stage: Stage;
  status: "pending" | "approved" | "denied" | "withdrawn" | "note";
  line: string;
  primitive?: Primitive;
  at: number;
};

export type Led = { on: boolean; appId: string; citizen: string };

/** One public channel. Every visitor watches the same Bureau and the same LED. */
export const bureau = realtime.channel({
  name: "bureau",
  topics: {
    stamp: { schema: staticSchema<Stamp>() },
    led: { schema: staticSchema<Led>() },
  },
});
