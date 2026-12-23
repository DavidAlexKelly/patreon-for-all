# Patreon for all

A non-profit membership site. Fans pay creators monthly, and the site takes only what it costs to run.

It has real accounts, posts, uploads, memberships, combined bills, messages and staff tools. **Payments are pretend until you add Stripe test keys.** With them, everything runs through Stripe's test mode, where no real money moves.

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

## Signing in

There are no passwords, so there are none to leak. People sign in with a link by email, with a passkey, or with Google or Apple once you've set those up. The same steps make an account the first time.

**To turn on Google** (free):

1. In the [Google Cloud console](https://console.cloud.google.com/), make a project and fill in the consent screen. Ask only for name and email.
2. Create an OAuth client ID of type "Web application".
3. Add the redirect address `http://localhost:3000/api/auth/callback/google`. For the live site, add the same path on your own domain.
4. Put the ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then restart. Never commit them.

**To turn on Apple**, you need Apple's paid developer programme and a live `https` address. Register `https://your-domain/api/auth/callback/apple` as the return address and fill in the four `APPLE_` settings. Restart the server at least every six months, because it signs a fresh key for Apple each time it starts. This hasn't been tried with Apple itself yet.

Both companies have rules for how their buttons look. Ours are plain text, so add their official logos before launch.

What we keep: name, email, which Google or Apple account is connected, the public half of each passkey, and where someone is signed in. Google's and Apple's access keys are thrown away. Deleting an account or changing how you sign in needs a sign-in from the last 15 minutes. On the live site, the staff area only opens after a passkey sign-in.

## Payments with Stripe

Stripe holds the cards, takes the payments and pays the creators. Our own code decides who owes what and when, so there's no fee for Stripe's subscription service. Card details go straight from the browser to Stripe. We keep only Stripe's reference and a label such as "Visa ending 4242".

**To turn it on in test mode:**

1. Make a free account at [stripe.com](https://stripe.com) and turn on Connect in the dashboard, as a platform that pays its users. That's the part that pays creators.
2. Copy the two test keys from Developers, API keys into `.env` as `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`. Never commit them.
3. With the database running, run `npm run stripe-check`. It tries joining, renewing, declines, bank approval, refunds and disputes with your keys, and says what worked.
4. Restart, then join a creator with card 4242 4242 4242 4242. To see a bank ask for approval, use 4000 0027 6000 3184.

To hear about disputes and dashboard refunds on your own computer, install [Stripe's command-line tool](https://docs.stripe.com/stripe-cli), run `stripe listen --forward-to localhost:3000/api/webhooks/stripe`, and put the `whsec_` secret it prints in `STRIPE_WEBHOOK_SECRET`.

Sample creators have no Stripe account, so you can join them but they're never paid. Make your own creator page to try payouts.

**For the live site:**

- Send events to `https://your-domain/api/webhooks/stripe`: `payment_intent.*`, `setup_intent.succeeded`, `charge.refunded`, `charge.dispute.*`, `refund.failed`, `payment_method.automatically_updated` and `payment_method.detached`. Add a second destination for connected accounts with `v2.core.account[configuration.recipient].capability_status_updated`.
- Set your own Stripe payouts to manual. Creators are paid on the 5th, once they're owed £10 or more, from the Stripe balance, and automatic payouts would empty it first.
- Register your domain for Apple Pay and Google Pay in Stripe's payment method settings.

**What it doesn't do yet:** Direct Debit is hidden with Stripe on, because Stripe doesn't yet offer it generally for automatic renewals or for payments split between creators. Creators need a UK bank account. Prices are in pounds.

## Commissions

Creators can take one-off work as well as memberships. Someone asks, the creator sends a price or says no, the person pays in full, and the creator delivers on a private page.

- **Who can offer them:** creators with 10 or more paying members. If they drop below that, new requests stop and existing work carries on. Creators choose whether anyone can ask, or only their paying members.
- **The money:** it's recorded as held, and joins the creator's earnings once the work is approved. If the person doesn't answer within 7 days of delivery, it's approved automatically. A creator's first three commissions wait 14 more days, in case a bank takes a payment back.
- **Ending early:** a creator can refund everything at any time. Anything else needs both people to agree. After 7 days without an answer, or if either reports a problem, staff decide in the staff area. If nothing is delivered within 7 days of the due date, the person can cancel for a full refund.
- **Limits:** £5 to £2,000 and up to 60 days a job. Anything still open after 80 days goes to staff.

These numbers are in `commissionRules` in `packages/shared/src/config.ts`. Ask Stripe whether they're happy with payments being held this way, and a solicitor about refund rights for custom work, before going live.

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
| `src/auth.ts` | Signing in |
| `src/billing.ts` | Joining, renewals, retries, refunds, payouts and the ledger |
| `src/read.ts` | What each page is allowed to see. Locked posts lose their content here |
| `src/actions.ts` | Every change someone can make, with its checks |
| `src/orders.ts` | Commissions |
| `src/payments.ts` | What billing asks of a payment company, and the pretend one |
| `src/stripe.ts`, `src/webhooks.ts` | The only code that talks to Stripe, and what Stripe tells us |
| `src/storage.ts` | Files, on local disk or S3-compatible storage |
| `src/worker.ts` | Scheduled posts, emails, renewals, payouts, reminders and tidying up |

## Rules the billing code keeps

- One combined bill per fan and period. The database refuses a second.
- Every charge has its own key. A lost reply is looked up again, never charged again.
- A payment is cancelled with Stripe before it's called failed, so nobody can pay for nothing.
- Messages from Stripe are only nudges. The answer always comes from asking Stripe.
- Ledger entries can't be changed or deleted, and each transaction must add up to zero.
- Every change locks the fan's profile first, so two changes can't deadlock.
- Months missed during a pause or an outage are never billed later.

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` and `npm run typecheck` | Code rules and types |
| `npm test` | Rules, access and billing on a real database, including a simulated 18 months |
| `npm run stripe-check` | The real flows with your own Stripe test keys |
| `npm run e2e` | Whole journeys in Chrome, on desktop and phone sizes. Run `npm run build` first |

The tests wipe their own databases, `app_test` and `app_e2e`. They never touch `app`.

## Before real people use it

- **Set up email and Google sign-in.** Sign-in links need a reliable email service, because people can't get in without them.
- **Take Stripe live.** Get Stripe's agreement to one charge being split between several creators, do the live set-up above, then switch to live keys with `ALLOW_REAL_MONEY=true`.
- **Scan uploads** for malware and known illegal images. Nothing does this yet.
- **Get legal and tax advice.** The terms, privacy and content rules pages are outlines. The 5% rate, VAT treatment, refund rules and reminder timings need checking.
- **Get an outside security test.**
- **Set up hosting**, HTTPS, database backups and monitoring. Only the website should be public. Keep the API behind it.
- **Check the name.** "Tuppence" is a working name and hasn't been cleared for use.

Not built yet: video conversion for slow connections, Discord roles, push notifications, group chat and podcast feeds.
