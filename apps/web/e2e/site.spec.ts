import { expect, type Page, test } from "@playwright/test";

const as = async (page: Page, who: "Fan" | "Creator" | "Staff") => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("button", { name: who, exact: true }).click();
  await page.waitForURL(/feed|studio|admin/);
};

test("a fan joins a creator, opens a paid post and cancels", async ({ page }) => {
  await as(page, "Fan");
  await page.goto("/p/p10");
  await expect(page.getByRole("heading", { name: /This is for/ })).toBeVisible();
  await page.getByRole("link", { name: /Join from £6/ }).click();
  await page.getByRole("radio", { name: /Yearly/ }).check();
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Join and pay £64.80" }).click();
  await expect(page.getByRole("heading", { name: "You've joined Slow Kiln" })).toBeVisible();
  await page.goto("/p/p10");
  await expect(page.locator("video")).toBeVisible();
  await page.goto("/memberships");
  await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await page.getByRole("button", { name: "Cancel membership" }).click();
  await expect(page.getByText(/^Ends /)).toBeVisible();
});

test("signed-out visitors are sent to sign in and back again", async ({ page }) => {
  await page.goto("/c/slow-kiln/join?tier=slow-kiln-t1");
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByRole("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("No account uses that email")).toBeVisible();
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByRole("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Join Slow Kiln" })).toBeVisible();
});

test("a sign-in link can't send people to another site", async ({ page }) => {
  await page.goto("/signin?next=//evil.example");
  await page.getByRole("button", { name: /passkey/ }).click();
  await page.waitForURL("**/feed");
});

test("a creator's draft saves itself, then publishes", async ({ page }) => {
  await as(page, "Creator");
  await page.goto("/studio/posts/new");
  await page.getByLabel("Title").fill("A test page");
  await page.getByRole("textbox", { name: "Text" }).fill("Some words for members.");
  await expect(page.getByText("Draft saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("heading", { name: "A test page" })).toBeVisible();
  await expect(page.getByText("Some words for members.")).toBeVisible();
  await page.goto("/studio/posts");
  await expect(page.getByRole("link", { name: "A test page" })).toHaveCount(1);
});

test("a creator uploads many files, fills titles from a CSV and publishes together", async ({ page }) => {
  await as(page, "Creator");
  await page.goto("/studio/upload");
  const files = Array.from({ length: 100 }, (_, i) => ({ name: `page_${i + 1}.png`, mimeType: "image/png", buffer: Buffer.from(`file ${i}`) }));
  await page.locator('input[type="file"][multiple]').setInputFiles(files);
  await page.context().setOffline(true);
  await expect(page.getByText("You're offline.")).toBeVisible();
  await page.context().setOffline(false);
  await page.locator('input[accept*="csv"]').setInputFiles({ name: "titles.csv", mimeType: "text/csv", buffer: Buffer.from("file,title,access\npage_1.png,The first one,public\n") });
  await expect(page.getByText("Filled in 1 file")).toBeVisible();
  await expect(page.getByText("100 of 100 files uploaded")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "Publish 100 posts" }).click();
  await expect(page.getByRole("link", { name: "The first one" })).toBeVisible();
});

test("messages reach the other person", async ({ page }) => {
  await as(page, "Fan");
  await page.goto("/messages?t=th1");
  await page.getByLabel("Your message").fill("I liked the mirror");
  await page.getByRole("button", { name: "Send" }).click();
  await as(page, "Creator");
  await page.goto("/messages?t=th1");
  await expect(page.getByLabel("Messages", { exact: true }).getByText("I liked the mirror")).toBeVisible();
});

test("staff take down a post, and visitors can no longer see it", async ({ page }) => {
  await as(page, "Staff");
  await page.getByRole("listitem").filter({ hasText: "Buying ply" }).getByRole("button", { name: "Take down" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Take down" }).click();
  await page.getByRole("button", { name: /^Log/ }).click();
  await expect(page.getByText(/Took down/)).toBeVisible();
  await as(page, "Fan");
  await page.goto("/p/p12");
  await expect(page.getByRole("heading", { name: "We can't find that page" })).toBeVisible();
});

test("no page overflows sideways or logs an error", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
  const visit = async (paths: string[]) => {
    for (const path of paths) {
      await page.goto(path, { waitUntil: "networkidle" });
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(extra, path).toBeLessThanOrEqual(0);
      await expect(page.locator("main :is(h1, h2):visible").first(), path).toBeVisible();
    }
  };
  await visit(["/", "/explore", "/fees", "/c/night-bus", "/p/p2", "/signin", "/signup", "/forgot", "/legal/terms"]);
  await as(page, "Fan");
  await visit(["/feed", "/memberships", "/memberships/bills/b3", "/messages", "/messages?t=th1", "/notifications", "/settings", "/settings?tab=notifications", "/settings?tab=payment", "/c/slow-kiln/join", "/studio/start"]);
  await as(page, "Creator");
  await visit(["/studio", "/studio/posts", "/studio/posts/p2", "/studio/upload", "/studio/collections", "/studio/tiers", "/studio/members", "/studio/earnings", "/studio/page", "/studio/settings", "/studio/import"]);
  await as(page, "Staff");
  await visit(["/admin"]);
  expect(problems).toEqual([]);
});
