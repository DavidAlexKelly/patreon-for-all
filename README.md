# Patreon for all

A non-profit membership site. Fans pay creators monthly, and the site takes only what it costs to run.

This repo currently holds the **v1 frontend**. It runs on sample data saved in your browser. There is no server yet, so no accounts are real, no files leave your computer and no money moves.

## Run it

You need Node 22 or later.

```sh
npm install
npm run dev
```

Open http://localhost:3000. The yellow bar at the bottom of every page lets you view the site as a fan, a creator or staff, and reset the sample data.

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` | Code style and React rules |
| `npm run typecheck` | TypeScript |
| `npm test` | Unit tests for billing, access and CSV files |
| `npm run build` | Production build |
| `npm run e2e` | Browser tests on desktop and phone sizes. Needs Chrome and a build first |

## What's here

- **Public:** home, explore, creator pages, posts, fees, sign-in and sign-up
- **Fans:** feed, joining, combined bills, plan changes, pausing, cancelling, messages, notifications, settings
- **Creators (`/studio`):** post editor with drafts and scheduling, bulk upload, collections, tiers, members, earnings, page editor, Patreon import
- **Staff (`/admin`):** reports, suspensions, refunds, a switch that pauses all renewals, and a log

## Where things live

Everything is in `apps/web/src`.

| Path | Holds |
| --- | --- |
| `config.ts` | Site name, fee rates, VAT rate and limits |
| `lib/store.ts` | Stands in for the API. Each function in `actions` matches one future API call |
| `lib/seed.ts` | Sample people, posts and bills |
| `lib/billing.ts` | Prices, fee splits, billing dates and combined bills |
| `lib/access.ts` | Who can open which post |
| `components/` | Shared interface parts |
| `app/` | Pages |

## Before this can go live

- **Enforce every rule on the server.** The browser checks only decide what to draw. The API must check access itself and never send locked content.
- **Repeat the billing sums on the server.** The ones here are for display.
- **Replace the payment picker** in `components/payment.tsx` with Stripe's payment form. Card details must never touch this code.
- **Connect real sign-in, storage, email and Discord.** These steps are marked "Demo only" on screen.
- **Get the legal pages written.** Terms, privacy and content rules are outlines.
- **Confirm the rates in `config.ts`.** The 5% platform rate and the VAT treatment are placeholders.
- **Check the name.** "Tuppence" is a working name and hasn't been cleared for use.
