import pg from "pg";

/** Every run starts from an empty database. */
export default async function setup() {
  const url = process.env.DATABASE_URL!;
  if (!new URL(url).pathname.includes("test")) throw new Error("The test database's name must include \"test\", because it gets wiped.");
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("drop schema public cascade; create schema public;");
  await c.end();
  const { migrate, pool } = await import("../src/db");
  await migrate();
  await pool.end();
}
