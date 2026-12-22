/** An error whose message is safe and useful to show to the person. */
export class Problem extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export const missing = (what = "That") => new Problem(404, `${what} doesn't exist any more.`);
