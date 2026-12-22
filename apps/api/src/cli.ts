import "./pretend";
import { db, migrate, pool, sql } from "./db";
import { env } from "./env";
import { seed } from "./seed";

const [command, arg] = process.argv.slice(2);
try {
  if (command === "migrate") await migrate();
  else if (command === "seed") {
    await migrate();
    console.log((await seed()) ? `Added sample data. Use the yellow bar on the site to view it as a fan, a creator or staff.` : "This database already has accounts, so nothing was added.");
  } else if (command === "fresh") {
    // For the browser tests. The name check stops this from wiping anything that matters.
    if (!/_(test|e2e)$/.test(new URL(env.DATABASE_URL).pathname)) throw new Error("Only a database whose name ends in _test or _e2e can be wiped.");
    await pool.query("drop schema public cascade; create schema public;");
    await migrate();
    await seed();
  } else if (command === "make-admin" && arg) {
    const n = await db.run(sql`update profiles set role = 'admin' where user_id = (select id from "user" where lower(email) = lower(${arg}) and "emailVerified")`);
    console.log(n ? `${arg} is now staff.` : `No confirmed account uses ${arg}.`);
    if (!n) process.exitCode = 1;
  } else {
    console.log("Commands: migrate, seed, make-admin <email>");
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
