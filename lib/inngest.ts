import { eventType, Inngest, staticSchema } from "inngest";
import { scoreMiddleware } from "inngest/experimental";
import { bureau, type Primitive, type Stage, type Stamp } from "./channel";

export { bureau };
export type { Primitive, Stage, Stamp };

export const inngest = new Inngest({
  id: "bureau-of-led-affairs",
  middleware: [scoreMiddleware()],
});

export type Application = {
  appId: string;
  citizenId: string;
  citizen: string;
  request: string;
  polite: boolean;
  presses: number;
};

export const buttonMashed = eventType("led/button.mashed", {
  schema: staticSchema<Omit<Application, "appId" | "polite">>(),
});
export const applicationFiled = eventType("led/application.filed", {
  schema: staticSchema<Application>(),
});
export const reviewRequested = eventType("led/department.review-requested", {
  schema: staticSchema<{ appId: string; citizen: string; request: string; department: string }>(),
});
export const memoFiled = eventType("led/memo.filed", {
  schema: staticSchema<{ appId: string; department: string; memo: string }>(),
});
export const notarizationRequested = eventType("led/notarization.requested", {
  schema: staticSchema<{ appId: string; citizen: string; request: string }>(),
});
export const cosigned = eventType("led/application.cosigned", {
  schema: staticSchema<{ appId: string; witness: string; self: boolean }>(),
});
export const objectionFiled = eventType("led/objection.filed", {
  schema: staticSchema<{ appId: string; objector: string }>(),
});
export const switchRequested = eventType("led/switch.requested", {
  schema: staticSchema<{ appId: string; citizen: string; request: string }>(),
});
export const citizenReacted = eventType("led/citizen.reacted", {
  schema: staticSchema<{ appId: string; satisfied: boolean }>(),
});
