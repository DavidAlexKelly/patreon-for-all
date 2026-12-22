import { buildApp } from "./app";
import { migrate, pool } from "./db";
import { env } from "./env";
import { startLive, stopLive } from "./live";
import { startWorker } from "./worker";

await migrate();
const app = await buildApp();
await startLive();
await app.listen({ port: env.PORT, host: env.HOST });
const stopWorker = startWorker();
console.log(`API ready on http://${env.HOST}:${env.PORT}`);

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, async () => {
  if (closing) return;
  closing = true;
  await stopLive();
  await app.close();
  await stopWorker();
  await pool.end();
  process.exit(0);
});
