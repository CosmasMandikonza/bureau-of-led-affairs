import { buttonMashed, citizenReacted, cosigned, inngest, objectionFiled } from "@/lib/inngest";

export const dynamic = "force-dynamic";

/** The only three things a citizen is permitted to say to the Bureau. */
const REQUESTS: Record<string, string> = {
  polite: "I would like the LED on, please.",
  plain: "LED on.",
  shout: "TURN THE LED ON NOW",
};

const isCitizen = (v: unknown): v is string => typeof v === "string" && /^Citizen #\d{4}$/.test(v);
const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{8,40}$/i.test(v);
const isApp = (v: unknown): v is string => typeof v === "string" && /^LED-[A-Z0-9]{3,8}$/.test(v);

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const bad = (error: string) => Response.json({ error }, { status: 400 });

  switch (body.type) {
    case "press": {
      const request = REQUESTS[String(body.request)];
      const presses = Math.min(Math.max(Number(body.presses) || 1, 1), 999);
      if (!request || !isCitizen(body.citizen) || !isId(body.citizenId)) return bad("Form incomplete.");
      await inngest.send(
        buttonMashed.create({ citizenId: body.citizenId, citizen: body.citizen, request, presses }),
      );
      break;
    }
    case "cosign": {
      if (!isApp(body.appId) || !isCitizen(body.citizen)) return bad("Form incomplete.");
      await inngest.send(
        cosigned.create({ appId: body.appId, witness: body.citizen, self: body.self === true }),
      );
      break;
    }
    case "object": {
      if (!isApp(body.appId) || !isCitizen(body.citizen)) return bad("Form incomplete.");
      await inngest.send(objectionFiled.create({ appId: body.appId, objector: body.citizen }));
      break;
    }
    case "react": {
      if (!isApp(body.appId)) return bad("Form incomplete.");
      await inngest.send(citizenReacted.create({ appId: body.appId, satisfied: body.satisfied === true }));
      break;
    }
    default:
      return bad("The Bureau does not recognise this form.");
  }

  return Response.json({ ok: true });
}
