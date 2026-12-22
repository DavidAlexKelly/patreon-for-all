import { type NextRequest, NextResponse } from "next/server";

/**
 * Passes API calls on to the server. Browsers only ever talk to this site, so
 * cookies stay first-party. API_URL is read when the site starts, not when it's built.
 */
export function proxy(req: NextRequest) {
  return NextResponse.rewrite(new URL(req.nextUrl.pathname + req.nextUrl.search, process.env.API_URL ?? "http://127.0.0.1:4000"));
}
export const config = { matcher: "/api/:path*" };
