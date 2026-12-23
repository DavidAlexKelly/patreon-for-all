import { remind, runBilling, runPayouts } from "./billing";
import { db, pool, sql, tx } from "./db";
import { runOrders } from "./orders";
import { sendEmails } from "./mail";
import { announce } from "./tell";
import { cleanFiles } from "./uploads";

export async function publishDue() {
  const due = await db.all(sql`select id from posts where status = 'scheduled' and publish_at <= now() order by publish_at limit 200`);
  for (const p of due) await tx(async (q) => { if (await q.run(sql`update posts set status = 'published' where id = ${p.id} and status = 'scheduled'`)) await announce(q, [p.id]); });
  return due.length;
}

const minute = 60_000;
const jobs: { name: string; every: number; run: () => Promise<unknown>; last: number }[] = [
  { name: "publish", every: minute, run: publishDue, last: 0 },
  { name: "email", every: minute / 6, run: sendEmails, last: 0 },
  { name: "billing", every: 5 * minute, run: () => runBilling(), last: 0 },
  { name: "payouts", every: 60 * minute, run: () => runPayouts(), last: 0 },
  { name: "commissions", every: 10 * minute, run: () => runOrders(), last: 0 },
  { name: "reminders", every: 60 * minute, run: () => remind(), last: 0 },
  { name: "tidy", every: 60 * minute, run: async () => { await cleanFiles(); await db.run(sql`delete from verification where "expiresAt" < now() - interval '1 day'`); await db.run(sql`delete from session where "expiresAt" < now()`); await db.run(sql`delete from notices where created_at < now() - interval '1 year'`); }, last: 0 },
];

/** Runs background jobs. Every job is safe to run on several servers at once, but one at a time saves work. */
export function startWorker() {
  let stop = false, running: Promise<void> = Promise.resolve();
  const loop = async () => {
    while (!stop) {
      const c = await pool.connect().catch(() => null);
      try {
        if (c && (await c.query("select pg_try_advisory_lock(727101) as ok")).rows[0].ok) {
          for (const j of jobs) if (!stop && Date.now() - j.last >= j.every) {
            j.last = Date.now();
            await j.run().catch((err) => console.error(`Job "${j.name}" failed`, err));
          }
          await c.query("select pg_advisory_unlock(727101)");
        }
      } catch (err) { console.error("Worker problem", err); } finally { c?.release(); }
      await new Promise((r) => setTimeout(r, 2000));
    }
  };
  running = loop();
  return async () => { stop = true; await running; };
}
