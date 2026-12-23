import { call } from "./store";

const AT_ONCE = 3;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const online = () => (navigator.onLine ? Promise.resolve() : new Promise<void>((r) => window.addEventListener("online", () => r(), { once: true })));

/** Tries again when the connection drops or the server is busy, but not when it says no. */
async function persist<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      await online();
      return await work();
    } catch (err) {
      const status = err instanceof Error && "status" in err ? Number(err.status) : 0;
      if ((status >= 400 && status < 500 && status !== 429) || tries >= 6) throw err;
      await wait(Math.min(15_000, 500 * 2 ** tries));
    }
  }
}

/**
 * Sends one file straight to storage in parts. Finished parts are remembered, so
 * pausing or losing the connection only repeats the parts that were in flight.
 */
export class Upload {
  private info?: { id: string; partBytes: number; parts: number };
  private done = new Map<number, string>();
  private flying = new Map<XMLHttpRequest, number>();
  private run = 0;
  private cancelled = false;
  constructor(readonly file: File, private readonly progress: (sent: number) => void, /** For a commission, rather than a post. */ private readonly commission = false) {}

  private report() {
    const size = this.info?.partBytes ?? 1;
    const whole = [...this.done.keys()].reduce((a, n) => a + Math.min(size, this.file.size - (n - 1) * size), 0);
    this.progress(Math.min(this.file.size, whole + [...this.flying.values()].reduce((a, b) => a + b, 0)));
  }

  private put(url: string, blob: Blob) {
    return new Promise<string>((ok, fail) => {
      const x = new XMLHttpRequest();
      const end = (f: () => void) => { this.flying.delete(x); f(); };
      x.open("PUT", url);
      x.setRequestHeader("content-type", "application/octet-stream");
      x.upload.onprogress = (e) => { this.flying.set(x, e.loaded); this.report(); };
      x.onload = () => end(() => { const tag = x.getResponseHeader("etag"); if (x.status < 300 && tag) ok(tag); else fail(new Error(`Part refused (${x.status})`)); });
      x.onerror = x.onabort = () => end(() => fail(new Error("Connection lost")));
      this.flying.set(x, 0);
      x.send(blob);
    });
  }

  /** Resolves when the file is stored, or with null if it was paused. */
  async start(): Promise<{ id: string; kind: "image" | "audio" | "video" | "file" } | null> {
    const run = ++this.run, stopped = () => run !== this.run;
    this.info ??= await persist(() => call<{ id: string; partBytes: number; parts: number }>("POST", "uploads", { name: this.file.name, size: this.file.size, ...(this.commission ? { commission: true } : {}) }));
    const { id, partBytes, parts } = this.info;
    const todo = Array.from({ length: parts }, (_, i) => i + 1).filter((n) => !this.done.has(n));
    const worker = async () => {
      while (!stopped()) {
        const n = todo.shift();
        if (!n) return;
        const tag = await persist(async () => {
          if (stopped()) return null;
          const { urls } = await call<{ urls: string[] }>("POST", `uploads/${id}/parts`, { numbers: [n] });
          return stopped() ? null : this.put(urls[0], this.file.slice((n - 1) * partBytes, n * partBytes)).catch((err) => { if (stopped()) return null; throw err; });
        });
        if (!tag) return;
        this.done.set(n, tag);
        this.report();
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
    if (stopped()) return null;
    const file = await persist(() => call<{ id: string; kind: "image" | "audio" | "video" | "file" }>("POST", `uploads/${id}/finish`, { parts: [...this.done].map(([number, etag]) => ({ number, etag })) }));
    if (this.cancelled) void call("DELETE", `uploads/${id}`).catch(() => {});
    return this.cancelled ? null : file;
  }
  pause() { this.run++; this.flying.forEach((_, x) => x.abort()); this.flying.clear(); this.report(); }
  cancel() { this.cancelled = true; this.pause(); if (this.info) void call("DELETE", `uploads/${this.info.id}`).catch(() => {}); }
}
