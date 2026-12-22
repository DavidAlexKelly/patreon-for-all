import type { FastifyReply } from "fastify";
import pg from "pg";
import { env } from "./env";

/** Pushes "something changed" to open pages. PostgreSQL carries it between servers. */
const open = new Map<string, Set<FastifyReply>>();
let client: pg.Client | null = null;
let stopped = false;

export async function startLive() {
  if (stopped) return;
  const c = new pg.Client({ connectionString: env.DATABASE_URL });
  let over = false;
  const retry = () => { if (!over) { over = true; client = null; if (!stopped) setTimeout(() => void startLive(), 2000).unref(); } };
  c.on("error", retry);
  c.on("end", retry);
  c.on("notification", (n) => {
    const { to, ...data } = JSON.parse(n.payload ?? "{}");
    open.get(to)?.forEach((r) => r.raw.write(`data: ${JSON.stringify(data)}\n\n`));
  });
  try {
    await c.connect();
    await c.query("listen live");
    client = c;
  } catch {
    retry();
  }
}
export async function stopLive() {
  stopped = true;
  open.forEach((set) => set.forEach((r) => r.raw.end()));
  await client?.end().catch(() => {});
}
const MAX_OPEN = 10;
export function subscribe(userId: string, reply: FastifyReply) {
  const mine = open.get(userId) ?? new Set();
  open.set(userId, mine);
  if (mine.size >= MAX_OPEN) mine.values().next().value?.raw.end();
  reply.hijack();
  reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
  reply.raw.write("retry: 3000\n\n");
  mine.add(reply);
  const beat = setInterval(() => reply.raw.write(": still here\n\n"), 25_000);
  reply.raw.on("close", () => { clearInterval(beat); mine.delete(reply); if (!mine.size && open.get(userId) === mine) open.delete(userId); });
}
