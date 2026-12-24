import { experiment, NonRetriableError } from "inngest";
import { createScorer } from "inngest/experimental";
import { z } from "zod";
import {
  applicationFiled,
  type Application,
  bureau,
  buttonMashed,
  citizenReacted,
  cosigned,
  inngest,
  memoFiled,
  notarizationRequested,
  objectionFiled,
  type Primitive,
  reviewRequested,
  type Stage,
  type Stamp,
  switchRequested,
} from "./inngest";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Matter = Pick<Application, "appId" | "citizen" | "request">;

/** Put one line in the public record. Every desk in the Bureau reports through here. */
function record(
  matter: Matter,
  stage: Stage,
  line: string,
  primitive?: Primitive,
  status: Stamp["status"] = "pending",
) {
  return inngest.realtime.publish(bureau.stamp, {
    appId: matter.appId,
    citizen: matter.citizen,
    request: matter.request,
    stage,
    status,
    line,
    primitive,
    at: Date.now(),
  });
}

const DEPARTMENTS = [
  "Department of Electrical Prudence",
  "Committee on Tasteful Brightness",
  "Ministry of Darkness",
];

const MEMOS: Record<string, string[]> = {
  "Department of Electrical Prudence": [
    "One LED draws 20 milliamps. We have seen worse.",
    "No objection, provided nobody licks the wire.",
  ],
  "Committee on Tasteful Brightness": [
    "Red is acceptable. We would have preferred a warmer red.",
    "Three seconds is tasteful. Four would be showing off.",
  ],
  "Ministry of Darkness": [
    "We oppose all light on principle. We were not asked to vote.",
    "Noted with regret.",
  ],
};

/**
 * DEBOUNCE. The intake window. Citizens mash the button; the Bureau waits for
 * three seconds of quiet and files exactly one application per citizen.
 */
export const intakeWindow = inngest.createFunction(
  {
    id: "intake-window",
    triggers: [buttonMashed],
    debounce: { key: "event.data.citizenId", period: "3s" },
  },
  async ({ event, step }) => {
    const { citizenId, citizen, request, presses } = event.data;

    const appId = await step.run("assign-case-number", () =>
      `LED-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    );
    const polite = /please/i.test(request);
    const matter = { appId, citizen, request };

    await step.run("acknowledge", () =>
      record(
        matter,
        "window",
        presses > 1
          ? `Button pressed ${presses} times. We heard you the first time. One application filed.`
          : "Button pressed once. How restrained. One application filed.",
        "debounce",
      ),
    );

    await step.sendEvent(
      "file-application",
      applicationFiled.create({ appId, citizenId, citizen, request, polite, presses }),
    );

    return { appId };
  },
);

/** AGENT EVALS, part two: a scorer that waits to hear how the citizen felt about it. */
export const satisfactionScorer = createScorer(
  inngest,
  { id: "score-citizen-satisfaction", schema: z.object({ appId: z.string() }) },
  async ({ step }) => {
    const reaction = await step.waitForEvent("wait-for-feedback-form", {
      event: citizenReacted,
      match: "data.appId",
      timeout: "10m",
    });
    if (reaction === null) return null;

    return { name: "citizen-satisfied", value: reaction.data.satisfied };
  },
);

/**
 * The whole Bureau. One application in, one LED on for three seconds out.
 */
export const processApplication = inngest.createFunction(
  {
    id: "process-application",
    triggers: [applicationFiled],
    // CONCURRENCY KEYS: one clerk per citizen. Nobody gets two lines moving at once.
    concurrency: [{ key: "event.data.citizenId", limit: 1 }],
    // PRIORITY: citizens who said "please" are seen first.
    priority: { run: "event.data.polite ? 120 : 0" },
    // CANCEL: any member of the public may object and end the matter.
    cancelOn: [{ event: objectionFiled, match: "data.appId" }],
    retries: 4,
    onFailure: async ({ event, error, step }) => {
      const matter = event.data.event.data;
      await step.run("post-denial", () =>
        record(matter, "closed", `DENIED. ${error.message}`, "fail fast", "denied"),
      );
    },
  },
  async ({ event, step, group, defer }) => {
    const matter: Matter = event.data;

    // PRIORITY, made visible.
    await step.run("take-a-number", () =>
      record(
        matter,
        "clerk",
        event.data.polite
          ? 'You said "please". Moved to the front of the queue.'
          : 'No "please" detected. Standard queue. Polite citizens go first.',
        "priority",
      ),
    );

    // FAIL FAST: shouting can never be approved, so do not retry it.
    await step.run("clerk-review", () => {
      const letters = matter.request.replace(/[^a-z]/gi, "");
      if (letters.length > 0 && letters === letters.toUpperCase()) {
        throw new NonRetriableError("Shouting at the Bureau. No retries. No appeals.");
      }
    });

    await step.run("announce-one-clerk", () =>
      record(matter, "clerk", "Tone acceptable. One clerk assigned to you, and only one.", "concurrency keys"),
    );

    // DURABLE STEPS: the clerk drops the stamp. The failed step is caught, and the run carries on
    // from here. Every step above is saved and never runs twice, however many times we come back.
    try {
      await step.run("stamp-the-form", async () => {
        await record(matter, "stamp", "The clerk dropped the rubber stamp. It rolled under the desk.", "durable steps");
        throw new NonRetriableError("Stamp under desk");
      });
    } catch {
      await step.run("retrieve-the-stamp", () =>
        record(
          matter,
          "stamp",
          "Stamp recovered and applied. Resuming exactly where we left off. Nothing above was redone.",
          "durable steps",
        ),
      );
    }

    // FAN-OUT: three departments review in parallel. Nobody waits for them.
    await step.sendEvent(
      "circulate-to-departments",
      DEPARTMENTS.map((department) => reviewRequested.create({ ...matter, department })),
    );
    await step.run("announce-circulation", () =>
      record(matter, "departments", "Copies sent to three departments at once. Their opinions are advisory and will be filed.", "fan-out"),
    );

    // INVOKE: the notary is a separate office with its own queue and its own rate limit.
    const seal = await step.invoke("visit-the-notary", {
      function: notary,
      data: matter,
    });

    // WAIT FOR EVENT: a member of the public must co-sign. The Bureau waits, costing nothing.
    await step.run("request-co-signature", () =>
      record(matter, "cosign", `Notarised (seal ${seal.serial}). Now a member of the public must co-sign. You have 3 minutes.`, "wait for event"),
    );
    const witness = await step.waitForEvent("wait-for-co-signature", {
      event: cosigned,
      match: "data.appId",
      timeout: "3m",
    });
    if (witness === null) {
      await step.run("lapse", () =>
        record(matter, "closed", "DENIED. Nobody would vouch for you. The LED stays off.", "wait for event", "denied"),
      );
      return { status: "lapsed" };
    }

    // SLEEP AND CANCEL: a cooling-off period. An objection cancels the run mid-sleep.
    await step.run("announce-cooling-off", () =>
      record(
        matter,
        "cooling",
        witness.data.self
          ? `Co-signed by ${witness.data.witness}, who is also the applicant. Frowned upon, but permitted. 12-second cooling-off period begins. Objections are open.`
          : `Co-signed by ${witness.data.witness}. 12-second cooling-off period begins. Objections are open.`,
        "sleep and cancel",
      ),
    );
    await step.sleep("cooling-off-period", "12s");

    // AGENT EVALS: two deputy under-clerks draft the approval letter. Which is more bureaucratic?
    const { result: letter, variant, experimentRef } = await group.experiment("approval-letter-tone", {
      variants: {
        terse: () => step.run("draft-terse", () => draftLetter("terse", matter, seal.serial)),
        verbose: () => step.run("draft-verbose", () => draftLetter("verbose", matter, seal.serial)),
      },
      select: experiment.weighted({ terse: 50, verbose: 50 }),
    });
    const words = letter.split(/\s+/).length;
    await step.score("score-bureaucracy", { name: "sufficiently-bureaucratic", value: words >= 25 });
    defer("score-satisfaction", {
      function: satisfactionScorer,
      data: { appId: matter.appId },
      experiment: experimentRef,
    });
    await step.run("publish-letter", () =>
      record(
        matter,
        "letter",
        `Approval letter (${variant} deputy, ${words} words, ${words >= 25 ? "sufficiently" : "insufficiently"} bureaucratic): "${letter}"`,
        "agent evals",
      ),
    );

    // INVOKE again: only the Switch Operator may touch the switch.
    await step.invoke("summon-switch-operator", { function: switchOperator, data: matter });

    await step.run("close-the-matter", () =>
      record(matter, "closed", "The LED was on for three seconds. Matter closed. Please rate your experience.", undefined, "approved"),
    );

    return { status: "illuminated", variant };
  },
);

function draftLetter(variant: "terse" | "verbose", matter: Matter, serial: string): string {
  if (variant === "terse") return `Approved. LED on. Three seconds. Seal ${serial}.`;
  return (
    `Pursuant to Form LED-1 as filed by ${matter.citizen}, and having regard to notarial seal ${serial}, ` +
    "the Bureau hereby authorises, without prejudice and on a strictly non-precedential basis, " +
    "the temporary illumination of one (1) light-emitting diode for a period not exceeding three (3) seconds."
  );
}

/** FAN-OUT target: each department deliberates on its own schedule and files a memo. */
export const departmentReview = inngest.createFunction(
  { id: "department-review", triggers: [reviewRequested] },
  async ({ event, step, attempt }) => {
    const { appId, department } = event.data;

    const memo = await step.run("deliberate", async () => {
      // A real retry: the Ministry loses its copy in the dark the first time. Inngest retries
      // this one step with backoff, and the memo turns up later in its own batch.
      if (department === "Ministry of Darkness" && attempt === 0) {
        throw new Error("Memo lost in the dark. Trying again.");
      }
      await wait(500 + Math.random() * 2500);
      const options = MEMOS[department] ?? ["No comment."];
      return options[Math.floor(Math.random() * options.length)];
    });

    await step.sendEvent("file-memo", memoFiled.create({ appId, department, memo }));

    return { department, memo };
  },
);

/**
 * BATCHING: the filing cabinet. Opening the drawer is expensive, so memos wait
 * and go in together, up to 5 at a time or whatever arrives in 5 seconds.
 */
export const filingCabinet = inngest.createFunction(
  {
    id: "filing-cabinet",
    triggers: [memoFiled],
    batchEvents: { maxSize: 5, timeout: "5s" },
  },
  async ({ events, step }) => {
    const memos = events.map((e) => e.data);
    const sample = memos[Math.floor(Math.random() * memos.length)];

    await step.run("open-drawer-once", () =>
      record(
        { appId: "", citizen: "", request: "" },
        "departments",
        `Filing cabinet: ${memos.length} memo${memos.length === 1 ? "" : "s"} filed with one opening of the drawer. Sample, from the ${sample.department}: "${sample.memo}"`,
        "batching",
        "note",
      ),
    );

    return { filed: memos.length };
  },
);

/**
 * THROTTLING: the notary has one hand and stamps at most 20 documents a minute.
 * Extra documents wait in line. They are not dropped and they are not retried.
 */
export const notary = inngest.createFunction(
  {
    id: "notary",
    triggers: [notarizationRequested],
    throttle: { limit: 20, period: "1m", burst: 3 },
  },
  async ({ event, step }) => {
    const matter: Matter = event.data;

    await step.run("announce", () =>
      record(matter, "notary", "Sent to the notary's office, a separate workflow. The notary stamps 20 documents a minute and not one more.", "invoke"),
    );

    const serial = await step.run("apply-seal", async () => {
      await wait(1500);
      return `N-${Math.floor(1000 + Math.random() * 9000)}`;
    });

    await step.run("announce-seal", () =>
      record(matter, "notary", "The notary reached your document at the regulated pace and stamped it.", "throttling"),
    );

    return { serial };
  },
);

/**
 * CONCURRENCY: there is one LED and one switch. One operator, one run at a time.
 */
export const switchOperator = inngest.createFunction(
  { id: "switch-operator", triggers: [switchRequested], concurrency: { limit: 1 } },
  async ({ event, step }) => {
    const matter: Matter = event.data;

    await step.run("illuminate-for-three-seconds", async () => {
      await record(matter, "switch", "The Switch Operator has been summoned. The LED is ON.", "invoke");
      await inngest.realtime.publish(bureau.led, { on: true, appId: matter.appId, citizen: matter.citizen });
      await wait(3000);
      await inngest.realtime.publish(bureau.led, { on: false, appId: matter.appId, citizen: matter.citizen });
    });

    return { seconds: 3 };
  },
);

/** The objections desk. cancelOn has already stopped the run; this posts the notice. */
export const objectionsDesk = inngest.createFunction(
  { id: "objections-desk", triggers: [objectionFiled] },
  async ({ event, step }) => {
    const { appId, objector } = event.data;

    await step.run("post-notice", () =>
      record(
        { appId, citizen: "", request: "" },
        "closed",
        `WITHDRAWN. ${objector} objected during the cooling-off period. The run was cancelled mid-sleep. The LED stays off.`,
        "sleep and cancel",
        "withdrawn",
      ),
    );
  },
);

const TROLLEY_NOTICES = [
  "The tea trolley has passed. Productivity is unchanged.",
  "A clerk has wound the office clock. It is still the wrong time.",
  "The stapler has been returned to its rightful desk. No questions were asked.",
  "The Ministry of Darkness has asked, again, that the blinds be closed.",
  "The suggestion box was emptied. It contained one suggestion: fewer forms. It has been filed.",
];

/**
 * CRON, as a courtesy to the brief: every five minutes the tea trolley does its round,
 * whether or not anybody wants an LED.
 */
export const teaTrolley = inngest.createFunction(
  { id: "tea-trolley", triggers: [{ cron: "*/5 * * * *" }] },
  async ({ step }) => {
    const notice = await step.run("push-the-trolley", () =>
      TROLLEY_NOTICES[Math.floor(Math.random() * TROLLEY_NOTICES.length)],
    );

    await step.run("post-notice", () =>
      record({ appId: "", citizen: "", request: "" }, "window", notice, undefined, "note"),
    );

    return { notice };
  },
);

export const functions = [
  intakeWindow,
  processApplication,
  departmentReview,
  filingCabinet,
  notary,
  switchOperator,
  objectionsDesk,
  satisfactionScorer,
  teaTrolley,
];
