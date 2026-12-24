# Bureau of LED Affairs

**One simple thing:** an LED turns on for three seconds.

**How:** you file Form LED-1 with a government office made of nine Inngest functions. Your
application is debounced, queued by politeness, reviewed, stamped, circulated to three departments,
notarised, co-signed by a stranger, left to cool off, approved in writing by a deputy under-clerk
whose prose is scored, and finally handed to the one person allowed to touch the switch.

**Try it: https://bureau-of-led-affairs.vercel.app**

![An approved application with its routing slip and Certificate of Illumination](docs/screenshot.png)

Built for Inngest's [12 Days of Workflows](https://www.inngest.com/12-days-of-workflows) build-a-thon.

## Why it's weird, and why it works

Every primitive is a joke you can see, not a config line you have to trust. The page has a
"Primitives witnessed" panel that lights a badge each time one actually fires in a live run, so
anyone can watch it reach 12 / 12. Everyone looking at the page sees the same LED and the same
public record, so one visitor can co-sign, or object to, another visitor's application.

There is no database. The live view is Inngest Realtime, and all state is the workflow itself.

## The twelve primitives

| # | Primitive | In the Bureau | Where |
| --- | --- | --- | --- |
| 1 | Durable steps | The clerk drops the rubber stamp. That step fails, the run carries on from that exact point, and nothing before it runs twice. The Ministry of Darkness also loses its memo and is retried with backoff. | `processApplication`, `departmentReview` |
| 2 | Fail fast | Shouting (`TURN THE LED ON NOW`) throws `NonRetriableError`. Denied at once, no retries, no appeals. | `clerk-review` |
| 3 | Invoke | The notary and the Switch Operator are separate functions, called with `step.invoke` and awaited. | `visit-the-notary`, `summon-switch-operator` |
| 4 | Wait for event | A member of the public must co-sign within 3 minutes, or the application lapses. | `wait-for-co-signature` |
| 5 | Sleep and cancel | A 12-second cooling-off `step.sleep`. Anyone may object, and `cancelOn` kills the run mid-sleep. | `cooling-off-period` |
| 6 | Concurrency keys | One clerk per citizen (`key: event.data.citizenId`). One LED, so the Switch Operator runs one at a time. | `processApplication`, `switchOperator` |
| 7 | Throttling | The notary stamps 20 documents a minute. The rest wait in line. | `notary` |
| 8 | Debounce | Mash the button all you like. After 3 quiet seconds, one application is filed, with your press count on it. | `intakeWindow` |
| 9 | Fan-out | One application becomes three review events, handled in parallel by three departments. | `circulate-to-departments` |
| 10 | Priority | Applicants who said "please" are seen first. | `processApplication` |
| 11 | Batching | Department memos go into the filing cabinet together: one drawer-opening per batch. | `filingCabinet` |
| 12 | Agent Evals | Two deputy under-clerks (terse, verbose) draft the approval letter in a `group.experiment`. It is scored for bureaucracy at once, and for citizen satisfaction later with a deferred scorer. | `approval-letter-tone` |

There is also a thirteenth thing: a tea trolley on a cron job (`teaTrolley`), which posts a notice
every five minutes whether or not anyone wants an LED. The brief mentioned a cron job.

All of it lives in [`lib/functions.ts`](lib/functions.ts).

## What you see

- **The LED.** One drawn 5mm LED at the top of the page, shared by everyone looking at it.
- **The routing slip.** Your application travels nine desks. Each is stamped as it passes, with the
  primitive that desk runs on printed beside it.
- **Primitives witnessed.** A badge lights the moment each primitive really fires. It reaches 12 / 12.
- **Things to try.** A five-item checklist that ticks itself off: get approved, mash the button, shout,
  object to somebody, co-sign for a stranger.
- **The certificate.** An approved citizen receives a Certificate of Illumination that tallies what
  three seconds of light cost the public.

## Run it locally

Needs Node 20+.

```sh
npm install
INNGEST_DEV=1 npm run dev      # the Bureau on :3000
npm run inngest                # the Inngest Dev Server on :8288
```

Open http://localhost:3000 and press the button.

`INNGEST_DEV=1 node scripts/e2e.mjs` files three applications (one polite, one shouted, one
objected to) and checks that all twelve primitives fire and the LED lights exactly once.

## Deploy

1. Import this repo into Vercel and deploy.
2. Add the Inngest integration for Vercel (it sets `INNGEST_SIGNING_KEY` and `INNGEST_EVENT_KEY`), then redeploy.
3. In Inngest Cloud, confirm the app `bureau-of-led-affairs` is synced from `https://YOUR-APP.vercel.app/api/inngest`.

## Stack

Next.js, Inngest (functions, flow control, experiments and scoring, Realtime). The deputy
under-clerks are deterministic stand-ins, like the fakes in the course repo, so no AI key is needed.

MIT licensed.
