import { getSubscriptionToken } from "inngest/realtime";
import { bureau, inngest } from "@/lib/inngest";

export const dynamic = "force-dynamic";

/** A read-only ticket to watch the Bureau work. */
export async function GET() {
  const token = await getSubscriptionToken(inngest, {
    channel: bureau,
    topics: ["stamp", "led"],
  });
  return Response.json(
    { key: token.key, apiBaseUrl: token.apiBaseUrl },
    { headers: { "Cache-Control": "no-store" } },
  );
}
