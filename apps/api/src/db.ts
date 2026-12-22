import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { env } from "./env";

pg.types.setTypeParser(20, Number); // bigint: every amount and size here is far below 2^53
pg.types.setTypeParser(1700, Number);
pg.types.setTypeParser(1082, (v) => v); // dates stay as YYYY-MM-DD

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 15 });
pool.on("error", (err) => console.error("Database connection lost", err.message));

export class Sql {
  constructor(readonly strings: readonly string[], readonly values: readonly unknown[]) {}
}
/** Builds a query with bound values. Another `sql` piece can be nested inside. */
export function sql(strings: TemplateStringsArray, ...values: unknown[]) {
  const s = [strings[0]];
  const v: unknown[] = [];
  values.forEach((value, i) => {
    if (value instanceof Sql) {
      s[s.length - 1] += value.strings[0];
      value.strings.slice(1).forEach((part, j) => { v.push(value.values[j]); s.push(part); });
      s[s.length - 1] += strings[i + 1];
    } else {
      v.push(value);
      s.push(strings[i + 1]);
    }
  });
  return new Sql(s, v);
}

// Rows are typed where they are used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export interface Db {
  all<T extends Row = Row>(q: Sql): Promise<T[]>;
  one<T extends Row = Row>(q: Sql): Promise<T | undefined>;
  run(q: Sql): Promise<number>;
}
const wrap = (client: pg.Pool | pg.PoolClient): Db => {
  const go = (q: Sql) => client.query(q.strings.reduce((a, s, i) => a + (i ? `$${i}` : "") + s, ""), q.values as unknown[]);
  return { all: async (q) => (await go(q)).rows, one: async (q) => (await go(q)).rows[0], run: async (q) => (await go(q)).rowCount ?? 0 };
};
export const db = wrap(pool);

export async function tx<T>(fn: (q: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(wrap(c));
    await c.query("commit");
    return out;
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

export const newId = () => randomBytes(10).toString("hex");
export const json = (v: unknown) => JSON.stringify(v);
export const isConflict = (err: unknown, name?: string) => err instanceof pg.DatabaseError && err.code === "23505" && (!name || err.constraint === name);

/** Runs each new file in migrations/ once, in order. */
export async function migrate(dir = new URL("../migrations/", import.meta.url)) {
  const c = await pool.connect();
  try {
    await c.query("select pg_advisory_lock(727100)");
    await c.query("create table if not exists migrations (name text primary key, ran_at timestamptz not null default now())");
    const done = new Set((await c.query("select name from migrations")).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      await c.query("begin");
      try {
        await c.query(await readFile(new URL(name, dir), "utf8"));
        await c.query("insert into migrations (name) values ($1)", [name]);
        await c.query("commit");
      } catch (err) {
        await c.query("rollback");
        throw new Error(`Migration ${name} failed`, { cause: err });
      }
      console.log(`Ran migration ${name}`);
    }
  } finally {
    await c.query("select pg_advisory_unlock(727100)").catch(() => {});
    c.release();
  }
}
