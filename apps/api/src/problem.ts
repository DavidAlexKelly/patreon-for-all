/** An error whose message is safe and useful to show to the person. */
export class Problem extends Error {
  /** `again` means signing in again will fix it. */
  constructor(readonly status: number, message: string, readonly again = false) { super(message); }
}
export const missing = (what = "That") => new Problem(404, `${what} doesn't exist any more.`);
