import { type Browser, type Page, expect, test } from "@playwright/test";

const as = async (page: Page, who: "Fan" | "Creator" | "Staff") => {
  await page.goto("/fees");
  await page.getByRole("contentinfo").getByRole("button", { name: who, exact: true }).click();
  await page.waitForURL({ Fan: /feed/, Creator: /studio/, Staff: /admin/ }[who]);
};
const main = (page: Page) => page.getByRole("main");
const newEmail = () => `new-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** Asks for a link on the sign-in page and gives back the one that was emailed. */
async function askForLink(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const mails = (await (await page.request.get("/api/dev/emails")).json()) as { recipient: string; body: string }[];
  return /http\S+/.exec(mails.find((m) => m.recipient === email)!.body)![0];
}
const pressSignIn = (page: Page) => main(page).getByRole("button", { name: "Sign in", exact: true }).click();
/** Joins the way a real person does, including the link in the email. */
async function signUp(page: Page, name: string, next = "/feed") {
  const email = newEmail();
  await page.goto(`/signup?next=${encodeURIComponent(next)}`);
  await page.goto(await askForLink(page, email));
  await pressSignIn(page);
  await page.waitForURL(`**${next}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  return email;
}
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
  const link = await askForLink(page, "sam@example.com");
  await page.goto(link);
  await pressSignIn(page);
  await expect(page.getByRole("heading", { name: "Join Slow Kiln" })).toBeVisible();
  await page.context().clearCookies();
  await page.goto(link);
  await pressSignIn(page);
  await expect(main(page).getByRole("alert")).toHaveText(/run out or been used/);
  await page.getByRole("link", { name: "Get a new link" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("a sign-in link can't send people to another site", async ({ page }) => {
  await page.goto("/signin?next=//evil.example");
  const link = new URL(await askForLink(page, "sam@example.com"));
  link.searchParams.set("next", "//evil.example");
  await page.goto(link.href);
  await pressSignIn(page);
  await page.waitForURL("**/feed");
});

test("cancelling at Google brings people back with a plain message", async ({ page }) => {
  let asked: URL | undefined;
  await page.route("https://accounts.google.com/**", (route) => {
    asked = new URL(route.request().url());
    const back = new URL(asked.searchParams.get("redirect_uri")!);
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("state", asked.searchParams.get("state")!);
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back.href)})</script>` });
  });
  await page.goto("/signin?next=/memberships");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(main(page).getByRole("alert")).toHaveText("You cancelled, so nothing changed.");
  expect(asked!.searchParams.get("redirect_uri")).toMatch(/\/api\/auth\/callback\/google$/);
  expect(asked!.searchParams.get("scope")!.split(" ").sort()).toEqual(["email", "openid", "profile"]);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/memberships");
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toHaveCount(0);
});

test("a passkey signs someone in, and an account can be deleted without a password", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await signUp(page, "Careful");
  await page.goto("/settings?tab=security");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("Passkey added")).toBeVisible();
  await page.context().clearCookies();
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.waitForURL("**/feed");
  const now = (await (await page.request.get("/api/auth/get-session")).json()) as { session: { method: string } };
  expect(now.session.method).toBe("passkey");
  await page.goto("/settings?tab=data");
  await page.getByRole("button", { name: "Delete account" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText("Account deleted")).toBeVisible();
});

test("an old sign-in is asked to sign in again before a risky change", async ({ page }) => {
  await signUp(page, "Unlocked");
  await page.route("**/api/a/deleteAccount", (r) => r.fulfill({ status: 403, json: { error: "To protect your account, sign in again before doing this.", again: true } }));
  await page.goto("/settings?tab=data");
  await page.getByRole("button", { name: "Delete account" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete account" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign in again" }).click();
  await page.waitForURL(/signin\?next=.*settings/);
  await expect(page.getByLabel("Email")).toBeVisible();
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

test("someone stays signed in when the site is briefly too busy to say who they are", async ({ page }) => {
  await as(page, "Fan");
  let refused = 0;
  await page.route("**/api/me", (r) => (refused++ < 2 ? r.fulfill({ status: 429, json: { error: "Slow down" } }) : r.fallback()));
  await page.goto("/fees");
  await expect(page.getByRole("button", { name: "Your account" })).toBeVisible();
  expect(refused).toBeGreaterThan(2);
});

test("a commission goes from a request to approved work", async ({ page, browser }) => {
  await page.goto("/c/night-bus");
  await page.getByRole("button", { name: "Commissions" }).click();
  await expect(page.getByRole("heading", { name: "You, on the night bus" })).toBeVisible();
  await signUp(page, "Marta Commissioner", "/c/night-bus/commission?offer=nb-o1");
  await page.getByLabel("What would you like?").fill("Me, asleep, with a trombone");
  await page.getByLabel("Add files").setInputFiles({ name: "trombone.png", mimeType: "image/png", buffer: pixel });
  await expect(page.getByText(/ready$/)).toBeVisible();
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for an answer" })).toBeVisible();
  const url = page.url();

  const maker = await second(browser, page);
  await as(maker, "Creator");
  await maker.goto("/studio/commissions");
  await maker.getByRole("link", { name: /For Marta Commissioner/ }).first().click();
  await expect(maker.getByText("Me, asleep, with a trombone")).toBeVisible();
  await expect.poll(() => maker.locator('img[src*="order-files"]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await maker.getByLabel("Your price, in pounds").fill("80");
  await maker.getByRole("button", { name: "Send this price" }).click();
  await expect(maker.getByRole("heading", { name: "Waiting for payment" })).toBeVisible();

  // The price arrives on its own, without reloading.
  await expect(page.getByRole("heading", { name: "Night Bus Comics said yes" })).toBeVisible();
  await page.getByRole("checkbox", { name: /I agree to pay £96.00/ }).check();
  await page.getByRole("button", { name: "Pay £96.00" }).click();
  await expect(page.getByRole("heading", { name: "Night Bus Comics is working on it" })).toBeVisible();

  const sendWork = async (note: string) => {
    await maker.getByLabel("Add finished files").setInputFiles({ name: "trombone-final.png", mimeType: "image/png", buffer: pixel });
    await maker.getByLabel("Note", { exact: true }).fill(note);
    await maker.getByRole("button", { name: "Send for approval" }).click();
    await expect(maker.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
  };
  await sendWork("First go");
  await page.getByRole("button", { name: "Ask for changes (2 left)" }).click();
  await page.getByLabel("What should be different?").fill("Bigger trombone");
  await page.getByRole("dialog").getByRole("button", { name: "Ask for changes" }).click();
  await expect(maker.getByText("Bigger trombone")).toBeVisible();
  await sendWork("Biggest trombone");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Approve and pay Night Bus Comics" }).click();
  await expect(page.getByRole("heading", { name: "Finished", exact: true })).toBeVisible();
  await expect(maker.getByText(/joins your earnings on/)).toBeVisible();

  // Nobody else can open it.
  const nosy = await second(browser, page);
  await as(nosy, "Fan");
  await nosy.goto(url);
  await expect(nosy.getByRole("heading", { name: "We can't find that page" })).toBeVisible();
});

test("two people can agree a part refund, and staff can settle a disagreement", async ({ page, browser }) => {
  const maker = await second(browser, page.url() === "about:blank" ? (await page.goto("/"), page) : page);
  await as(maker, "Creator");
  const start = async (name: string) => {
    await signUp(page, name, "/c/night-bus/commission?offer=nb-o1");
    await page.getByLabel("What would you like?").fill("A hat");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByRole("heading", { name: "Waiting for an answer" })).toBeVisible();
    await maker.goto(new URL(page.url()).pathname);
    await maker.getByRole("button", { name: "Send this price" }).click();
    await page.getByRole("checkbox", { name: /I agree to pay/ }).check();
    await page.getByRole("button", { name: "Pay £72.00" }).click();
    await expect(page.getByRole("heading", { name: /is working on it/ })).toBeVisible();
  };
  await start("Part Refund");
  await page.getByRole("button", { name: "End this early" }).click();
  await page.getByRole("radio", { name: /Part of it/ }).check();
  await page.getByLabel("Refund, in pounds").fill("36");
  await page.getByRole("button", { name: "Send this offer" }).click();
  await maker.getByRole("button", { name: "Agree", exact: true }).click();
  await expect(maker.getByRole("heading", { name: "Finished", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "See the bill" }).click();
  await expect(main(page).getByText("-£36.00")).toBeVisible();

  await page.context().clearCookies();
  await start("Unhappy Client");
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByLabel("What's gone wrong?").fill("No hat");
  await page.getByRole("button", { name: "Tell staff" }).click();
  await expect(page.getByRole("heading", { name: "Staff are looking at this" })).toBeVisible();
  const staff = await second(browser, page);
  await as(staff, "Staff");
  await staff.getByRole("button", { name: /^Commissions \(/ }).click();
  await staff.getByRole("link", { name: /Unhappy Client/ }).click();
  await staff.getByLabel("Refund to the client, in pounds").fill("72");
  await staff.getByLabel("Reason").fill("There was no hat.");
  await staff.getByRole("button", { name: "Refund £72.00 and finish" }).click();
  await expect(page.getByRole("heading", { name: "Cancelled" })).toBeVisible();
});

test("a new creator can prepare commissions, but not switch them on", async ({ page }) => {
  await signUp(page, "Small Maker", "/studio/start");
  await page.getByLabel("What's your page called?").fill("Tiny Page");
  await page.getByLabel("What do you make, in one line?").fill("Small things");
  await page.getByRole("button", { name: "Create my page" }).click();
  await expect(page.getByRole("heading", { name: "Get your page ready" })).toBeVisible();
  await page.goto("/studio/commissions");
  await expect(page.getByRole("heading", { name: "Commissions open at 10 paying members" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start taking commissions" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add a commission" }).click();
  await page.getByLabel("What is it?").fill("A tiny hat");
  await page.getByRole("button", { name: "Save commission" }).click();
  await expect(page.getByRole("heading", { name: "A tiny hat" })).toBeVisible();
  await page.getByLabel("Who can ask").selectOption("members");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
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
  await visit(["/", "/explore", "/fees", "/c/night-bus", "/p/p2", "/p/p6", "/signin", "/signup", "/signin/link", "/legal/terms"]);
  await as(page, "Fan");
  await page.goto("/memberships");
  const bill = await page.locator('a[href*="/bills/"]').first().getAttribute("href");
  await page.goto("/commissions");
  const job = await page.locator('main a[href^="/commissions/"]').first().getAttribute("href");
  await visit(["/feed", "/memberships", bill!, "/commissions", job!, "/messages", "/messages?t=th1", "/notifications", "/settings", "/settings?tab=security", "/settings?tab=notifications", "/settings?tab=payment", "/settings?tab=data", "/c/slow-kiln/join", "/studio/start"]);
  await as(page, "Creator");
  await visit(["/studio", "/studio/posts", "/studio/posts/p2", "/studio/upload", "/studio/collections", "/studio/tiers", "/studio/commissions", "/studio/members", "/studio/earnings", "/studio/page", "/studio/settings", "/studio/import"]);
  await as(page, "Staff");
  await visit(["/admin"]);
  expect(problems).toEqual([]);
});
