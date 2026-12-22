import { createHmac } from "node:crypto";
import { type Browser, type Page, expect, test } from "@playwright/test";

const as = async (page: Page, who: "Fan" | "Creator" | "Staff") => {
  await page.goto("/fees");
  await page.getByRole("contentinfo").getByRole("button", { name: who, exact: true }).click();
  await page.waitForURL({ Fan: /feed/, Creator: /studio/, Staff: /admin/ }[who]);
};
const main = (page: Page) => page.getByRole("main");
const PASSWORD = "four random words here";
const newEmail = () => `new-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** Signs up the way a real person does, including the link in the email. */
async function signUp(page: Page, name: string, next = "/feed") {
  const email = newEmail();
  await page.goto(`/signup?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const mails = (await (await page.request.get("/api/dev/emails")).json()) as { recipient: string; body: string }[];
  await page.goto(/http\S+/.exec(mails.find((m) => m.recipient === email)!.body)![0]);
  await page.waitForURL(`**${next}`);
  return email;
}
function totp(secret: string) {
  const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))), counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest(), at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const signIn = async (page: Page, email: string) => {
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
};
const second = async (browser: Browser, page: Page) => (await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: page.viewportSize() })).newPage();
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("someone signs up, joins a creator, opens a paid post, then takes a refund", async ({ page }) => {
  await signUp(page, "Robin New");
  await page.goto("/p/p10");
  await expect(page.getByRole("heading", { name: "This is for paid members" })).toBeVisible();
  await page.getByRole("link", { name: /Join from £6/ }).click();
  await page.getByRole("radio", { name: /Yearly/ }).check();
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Join and pay £64.80" }).click();
  await expect(page.getByRole("heading", { name: "You've joined Slow Kiln" })).toBeVisible();
  await page.goto("/p/p10");
  await expect.poll(() => page.locator("video").evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
  await page.goto("/memberships");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "End now and get a refund" }).click();
  await expect(page.getByText("Membership ended and refunded")).toBeVisible();
  await page.goto("/p/p10");
  await expect(page.getByRole("heading", { name: "This is for paid members" })).toBeVisible();
});

test("signed-out visitors sign in and carry on where they were", async ({ page }) => {
  await page.goto("/c/slow-kiln/join?tier=slow-kiln-t1");
  await main(page).getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password").fill("the wrong password");
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("That email and password don't match")).toBeVisible();
  await page.getByLabel("Password").fill("tuppence-dev");
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Join Slow Kiln" })).toBeVisible();
});

test("a sign-in link can't send people to another site", async ({ page }) => {
  await page.goto("/signin?next=//evil.example");
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password").fill("tuppence-dev");
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/feed");
});

test("a forgotten password can be reset by email", async ({ page }) => {
  const email = await signUp(page, "Forgetful");
  await page.context().clearCookies();
  await page.goto("/forgot");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const mails = (await (await page.request.get("/api/dev/emails")).json()) as { recipient: string; subject: string; body: string }[];
  await page.goto(/http\S+/.exec(mails.find((m) => m.recipient === email && m.subject.includes("Reset"))!.body)![0]);
  await page.getByLabel("New password").fill("a completely new one");
  await page.getByRole("button", { name: "Save password" }).click();
  await page.waitForURL("**/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a completely new one");
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/feed");
});

test("two-step sign-in asks for a code, and passkeys work", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const email = await signUp(page, "Careful");
  await page.goto("/settings?tab=security");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("Passkey added")).toBeVisible();
  await page.getByRole("button", { name: "Turn on" }).click();
  const box = page.getByRole("dialog");
  await box.getByLabel("Your password").fill(PASSWORD);
  await box.getByRole("button", { name: "Continue" }).click();
  const secret = (await box.locator("strong").innerText()).trim();
  await box.getByLabel("Code from the app").fill(totp(secret));
  await box.getByRole("button", { name: "Turn on" }).click();
  await box.getByRole("button", { name: "I've saved them" }).click();
  await page.context().clearCookies();
  await signIn(page, email);
  await page.getByLabel("Code from your authenticator app").fill("000000");
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("That code isn't right")).toBeVisible();
  await page.getByLabel("Code from your authenticator app").fill(totp(secret));
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/feed");
  await page.context().clearCookies();
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.waitForURL("**/feed");
});

test("a new creator sets up a page, and a draft saves itself then publishes", async ({ page, browser }) => {
  await signUp(page, "Casey Maker", "/studio/start");
  await page.getByLabel("What's your page called?").fill("Paper Boats");
  await page.getByLabel("What do you make, in one line?").fill("Boats, from paper");
  await page.getByRole("button", { name: "Create my page" }).click();
  await expect(page.getByRole("heading", { name: "Get your page ready" })).toBeVisible();
  await page.goto("/studio/tiers");
  await page.getByRole("button", { name: "New tier" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Deckhand");
  await page.getByRole("button", { name: "Save tier" }).click();
  await expect(page.getByRole("heading", { name: "Deckhand" })).toBeVisible();
  await page.goto("/studio/posts/new");
  await page.getByLabel("Title").fill("A test page");
  await page.getByRole("textbox", { name: "Text" }).fill("Some words for members.");
  await expect(page.getByText("Draft saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.waitForURL("**/p/*");
  await expect(page.getByText("Some words for members.")).toBeVisible();
  const url = page.url();
  await page.goto("/studio/posts");
  await expect(page.getByRole("link", { name: "A test page" })).toHaveCount(1);
  const visitor = await second(browser, page);
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { name: "This is for paid members" })).toBeVisible();
  expect(await visitor.content()).not.toContain("Some words for members");
  await visitor.context().close();
});

test("a creator uploads 100 files, fills titles from a CSV and publishes together", async ({ page }) => {
  test.setTimeout(150_000);
  await as(page, "Creator");
  await page.goto("/studio/upload");
  const files = Array.from({ length: 100 }, (_, i) => ({ name: `page_${i + 1}.png`, mimeType: "image/png", buffer: pixel }));
  await page.locator('input[type="file"][multiple]').setInputFiles(files);
  const title = `First ${Date.now()}`;
  await page.locator('input[accept*="csv"]').setInputFiles({ name: "titles.csv", mimeType: "text/csv", buffer: Buffer.from(`file,title,access\npage_1.png,${title},public\n`) });
  await expect(page.getByText("Filled in 1 file")).toBeVisible();
  await expect(page.getByText("100 of 100 files uploaded")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "Publish 100 posts" }).click();
  await page.getByRole("link", { name: title }).click();
  await page.getByRole("button", { name: "Preview" }).waitFor();
  await page.goto(page.url().replace("/studio/posts/", "/p/"));
  await expect.poll(() => page.getByRole("img", { name: title }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
});

test("a big upload carries on after the connection drops", async ({ page }) => {
  await as(page, "Creator");
  await page.goto("/studio/upload");
  const big = Buffer.concat([pixel, Buffer.alloc(42 * 1024 * 1024, 1)]);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "big scan.png", mimeType: "image/png", buffer: big });
  await page.context().setOffline(true);
  await expect(page.getByText("You're offline.")).toBeVisible();
  await expect(page.getByText("0 of 1 file uploaded")).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText("1 of 1 file uploaded")).toBeVisible({ timeout: 45_000 });
});

test("a message appears on the other person's screen without reloading", async ({ page, browser }) => {
  await as(page, "Creator");
  await page.goto("/messages?t=th1");
  await expect(page.getByLabel("Messages", { exact: true })).toContainText("N29");
  const sam = await second(browser, page), text = `Hello ${Date.now()}`;
  await as(sam, "Fan");
  await sam.goto("/messages?t=th1");
  await sam.getByLabel("Your message").fill(text);
  await sam.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Messages", { exact: true })).toContainText(text);
  await sam.context().close();
});

test("a fan reports a post, staff take it down, and it's gone", async ({ page }) => {
  const title = `Rude ${Date.now()}`;
  await as(page, "Creator");
  await page.goto("/studio/posts/new");
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: /Everyone/ }).check();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.waitForURL("**/p/*");
  const url = page.url();
  await as(page, "Fan");
  await page.goto(url);
  await main(page).getByRole("button", { name: "Report" }).click();
  await page.getByRole("radio", { name: "Hate or harassment" }).check();
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Report sent to our staff")).toBeVisible();
  await as(page, "Staff");
  await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: "Take down" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Take down" }).click();
  await expect(page.getByText("Taken down", { exact: true })).toBeVisible();
  await as(page, "Fan");
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "We can't find that page" })).toBeVisible();
});

test("no page overflows sideways or logs an error", async ({ page }) => {
  test.setTimeout(150_000);
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
  const visit = async (paths: string[]) => {
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator("main :is(h1, h2):visible").first(), path).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Loading" }), path).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    }
  };
  await visit(["/", "/explore", "/fees", "/c/night-bus", "/p/p2", "/p/p6", "/signin", "/signup", "/forgot", "/reset", "/legal/terms"]);
  await as(page, "Fan");
  await page.goto("/memberships");
  const bill = await page.locator('a[href*="/bills/"]').first().getAttribute("href");
  await visit(["/feed", "/memberships", bill!, "/messages", "/messages?t=th1", "/notifications", "/settings", "/settings?tab=security", "/settings?tab=notifications", "/settings?tab=payment", "/settings?tab=data", "/c/slow-kiln/join", "/studio/start"]);
  await as(page, "Creator");
  await visit(["/studio", "/studio/posts", "/studio/posts/p2", "/studio/upload", "/studio/collections", "/studio/tiers", "/studio/members", "/studio/earnings", "/studio/page", "/studio/settings", "/studio/import"]);
  await as(page, "Staff");
  await visit(["/admin"]);
  expect(problems).toEqual([]);
});
