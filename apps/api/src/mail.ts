import nodemailer from "nodemailer";
import { site } from "@app/shared/config";
import { type Db, db, sql, tx } from "./db";
import { env } from "./env";

const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;

/** Emails are saved first and sent by the worker, so a mail outage never blocks a page or loses a notice. */
export const queueEmail = (q: Db, to: string, subject: string, body: string) =>
  q.run(sql`insert into emails (recipient, subject, body) values (${to}, ${subject.replace(/[\r\n]+/g, " ")}, ${`${body}\n\n${site.name}\n${env.WEB_URL}`})`);

export async function sendEmails() {
  if (!transport) return 0; // In development they stay in the table and at /api/dev/emails.
  let sent = 0;
  for (;;) {
    const more = await tx(async (q) => {
      const e = await q.one(sql`select * from emails where sent_at is null and next_try_at <= now() and tries < 10 order by id limit 1 for update skip locked`);
      if (!e) return false;
      try {
        await transport.sendMail({ from: env.MAIL_FROM, to: e.recipient, subject: e.subject, text: e.body });
        await q.run(sql`update emails set sent_at = now(), body = '' where id = ${e.id}`);
        sent += 1;
      } catch (err) {
        console.error("Email failed", e.id, err instanceof Error ? err.message : err);
        await q.run(sql`update emails set tries = tries + 1, next_try_at = now() + interval '1 minute' * power(2, tries) where id = ${e.id}`);
      }
      return true;
    });
    if (!more) return sent;
  }
}
export const latestEmails = () => db.all(sql`select recipient, subject, body, created_at from emails order by id desc limit 30`);
