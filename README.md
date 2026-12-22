# Patreon for all

A non-profit membership site. Fans pay creators monthly, and the site takes only what it costs to run.

It has real accounts, posts, uploads, memberships, combined bills, messages and staff tools. **Payments are pretend for now.** The billing system is complete, but it talks to a test payment company until Stripe is connected.

## Run it

You need [Node 22 or later](https://nodejs.org) and [Docker](https://www.docker.com/products/docker-desktop/).

```sh
npm install
cp .env.example .env
npm run db      # starts PostgreSQL
npm run seed    # adds sample creators, fans and six months of bills
npm run dev
```

Open http://localhost:3000. The yellow bar at the bottom lets you view the sample data as a fan, a creator or staff. No email is sent in development. Read what would have gone out at http://localhost:3000/api/dev/emails.

To make your own account staff, run `npm run make-admin -- you@example.com`.

## How it fits together

| Folder | What it is |
| --- | --- |
| `apps/web` | The website, in Next.js. It passes `/api` calls to the server |
| `apps/api` | The server, in Fastify, and its background jobs |
| `packages/shared` | Rules both use: prices, fee splits, billing dates and who can open a post |

Inside `apps/api`:

| Path | Holds |
| --- | --- |
| `migrations/` | The database. New files run once, in order, when the server starts |
| `src/billing.ts` | Joining, renewals, retries, refunds, payouts and the ledger |
| `src/read.ts` | What each page is allowed to see. Locked posts lose their content here |
| `src/actions.ts` | Every change someone can make, with its checks |
| `src/payments.ts` | The only code that talks to a payment company |
| `src/storage.ts` | Files, on local disk or S3-compatible storage |
| `src/worker.ts` | Scheduled posts, emails, renewals, payouts, reminders and tidying up |

## Rules the billing code keeps

- One combined bill per fan and period. The database refuses a second.
- Every charge has its own key. A lost reply is looked up again, never charged again.
- Ledger entries can't be changed or deleted, and each transaction must add up to zero.
- Every change locks the fan's profile first, so two changes can't deadlock.
- Months missed during a pause or an outage are never billed later.

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` and `npm run typecheck` | Code rules and types |
| `npm test` | Rules, access and billing on a real database, including a simulated 18 months |
| `npm run e2e` | Whole journeys in Chrome, on desktop and phone sizes. Run `npm run build` first |

The tests wipe their own databases, `app_test` and `app_e2e`. They never touch `app`.

## Before real people use it

- **Connect Stripe.** Write a second version of the `Payments` interface, add Stripe's payment form in `components/payment.tsx`, handle its webhooks and disputes, and use Stripe Connect for creator identity checks and payouts. "Set up payouts" only marks the step as done today.
- **Scan uploads** for malware and known illegal images. Nothing does this yet.
- **Get legal and tax advice.** The terms, privacy and content rules pages are outlines. The 5% rate, VAT treatment, refund rules and reminder timings need checking.
- **Get an outside security test.**
- **Set up hosting**, HTTPS, database backups and monitoring. Only the website should be public. Keep the API behind it.
- **Check the name.** "Tuppence" is a working name and hasn't been cleared for use.

Not built yet: video conversion for slow connections, Discord roles, push notifications, group chat and podcast feeds.
