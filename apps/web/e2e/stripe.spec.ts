import { type Page, expect, test } from "@playwright/test";
import { fakeStripeJs } from "./stripe-js";

const FAKE = "http://127.0.0.1:4242";
const main = (page: Page) => page.getByRole("main");
const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://js.stripe.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: fakeStripeJs(FAKE) }));
});
test.afterEach(() => expect(errors).toEqual([]));

async function signUp(page: Page, name: string, next: string) {
  const email = `pay-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const mails = (await (await page.request.get("/api/dev/emails")).json()) as { recipient: string; body: string }[];
  await page.goto(/http\S+/.exec(mails.find((m) => m.recipient === email)!.body)![0]);
  await main(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await page.goto(next);
}
const card = (page: Page, n: string) => page.getByLabel("Card number").fill(n);
const agree = (page: Page) => page.getByRole("checkbox", { name: /I agree/ }).check();
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("a declined card says why, then a good one works and is offered next time", async ({ page }) => {
  await signUp(page, "Payer", "/c/slow-kiln/join");
  await agree(page);
  await page.getByRole("button", { name: /Join and pay/ }).click();
  await expect(main(page).getByRole("alert")).toHaveText("Your card number is incomplete.");
  await card(page, "4000 0000 0000 0002");
  await page.getByRole("button", { name: /Join and pay/ }).click();
  await expect(main(page).getByRole("alert")).toHaveText("Your card was declined.");
  await page.getByRole("radio", { name: /Yearly/ }).check();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shown: { amount: number } }).shown.amount)).toBe(6480);
  await card(page, "4242 4242 4242 4242");
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Join and pay £64.80" }).click();
  await expect(page.getByRole("heading", { name: "You've joined Slow Kiln" })).toBeVisible();
  await page.goto("/c/night-bus/join");
  await expect(page.getByRole("radio", { name: /Visa ending 4242/ })).toBeChecked();
  await expect(page.getByLabel("Card number")).toHaveCount(0);
  await agree(page);
  await page.getByRole("button", { name: /Join and pay/ }).click();
  await expect(page.getByRole("heading", { name: /You've joined/ })).toBeVisible();
});

test("a bank can ask someone to approve a payment, and refusing is safe", async ({ page }) => {
  await signUp(page, "Approver", "/c/slow-kiln/join");
  await agree(page);
  await card(page, "4000 0027 6000 3184");
  await page.getByRole("button", { name: /Join and pay/ }).click();
  await page.getByRole("button", { name: "Refuse" }).click();
  await expect(main(page).getByRole("alert")).toHaveText("We couldn't confirm it was you.");
  await page.getByRole("button", { name: /Join and pay/ }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "You've joined Slow Kiln" })).toBeVisible();
  await page.getByRole("link", { name: "See your receipt" }).click();
  await expect(main(page).getByText("Paid", { exact: true })).toBeVisible();
});

test("a card can be added and changed in Settings", async ({ page }) => {
  await signUp(page, "Saver", "/settings?tab=payment");
  await card(page, "4000 0027 6000 3184");
  await page.getByRole("button", { name: "Save card" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(main(page).getByText("Visa ending 4242")).toBeVisible();
  await page.getByRole("button", { name: "Change card" }).click();
  await card(page, "4000 0000 0000 0002");
  await page.getByRole("button", { name: "Save card" }).click();
  await expect(main(page).getByRole("alert")).toHaveText("Your card was declined.");
  expect(await wide(page)).toBeLessThanOrEqual(0);
});

test("a commission is paid through Stripe, with the bank's approval", async ({ page, browser }) => {
  await signUp(page, "Commissioner", "/c/night-bus/commission?offer=nb-o1");
  await page.getByLabel("What would you like?").fill("A hat");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for an answer" })).toBeVisible();
  const maker = await (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage();
  await maker.goto("/fees");
  await maker.getByRole("contentinfo").getByRole("button", { name: "Creator", exact: true }).click();
  await maker.waitForURL(/studio/);
  await maker.goto(new URL(page.url()).pathname);
  await maker.getByRole("button", { name: "Send this price" }).click();
  await card(page, "4000 0027 6000 3184");
  await page.getByRole("checkbox", { name: /I agree to pay/ }).check();
  await page.getByRole("button", { name: "Pay £72.00" }).click();
  await page.getByRole("button", { name: "Refuse" }).click();
  await expect(main(page).getByRole("alert")).toHaveText("We couldn't confirm it was you.");
  await page.getByRole("button", { name: "Pay £72.00" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Night Bus Comics is working on it" })).toBeVisible();
  // Leaves the creator free for the next run.
  await maker.getByRole("button", { name: "End this early" }).click();
  await maker.getByRole("button", { name: "Cancel and refund" }).click();
  await expect(page.getByRole("heading", { name: "Cancelled" })).toBeVisible();
});

test("a creator sets up payouts on Stripe's site and comes back ready", async ({ page }) => {
  await page.route("https://connect.stripe.com/**", async (r) => {
    await fetch(`${FAKE}/_test/verify/latest/account`);
    return r.fulfill({ contentType: "text/html", body: `<script>location.replace("http://localhost:3100/studio/settings?payouts=done")</script>` });
  });
  await signUp(page, "New Maker", "/studio/start");
  await page.getByLabel("What's your page called?").fill("Tin Whistles");
  await page.getByLabel("What do you make, in one line?").fill("Tunes");
  await page.getByRole("button", { name: "Create my page" }).click();
  await expect(page.getByRole("heading", { name: "Get your page ready" })).toBeVisible();
  await page.goto("/studio/settings");
  await page.getByRole("button", { name: "Set up payouts with Stripe" }).click();
  await page.waitForURL("**/studio/settings?payouts=done");
  await expect(main(page).getByText("Verified")).toBeVisible();
});

test("the page explains itself when Stripe's form can't load", async ({ page }) => {
  await page.unroute("https://js.stripe.com/**");
  await page.route("https://js.stripe.com/**", (r) => r.abort());
  await signUp(page, "Blocked", "/c/slow-kiln/join");
  await expect(main(page).getByRole("alert")).toContainText("The payment form didn't load");
});
