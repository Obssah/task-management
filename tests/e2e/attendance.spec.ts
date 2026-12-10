/**
 * Attendance (SPEC.md §15) as people use it: a phone with a passkey, a front camera and a
 * location, and the code of the entrance screen. Runs once, in the phone project.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { stateFor, USERS } from "./helpers";

const OFFICE = { latitude: 9.0108, longitude: 38.7613 };

const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());
// Daniel works around the clock here: a punch more than four hours outside someone's hours is
// flagged for review, so with office hours this file would pass or fail by the time of day.
test.beforeAll(async () => {
  const { id, orgId } = await prisma.user.findUniqueOrThrow({ where: { email: USERS.member } });
  const hours = { workDays: [0, 1, 2, 3, 4, 5, 6], workStartMin: 0, workEndMin: 1439 };
  await prisma.notificationSettings.upsert({
    where: { userId: id },
    create: { userId: id, orgId, ...hours },
    update: hours,
  });
});

test.use({
  storageState: stateFor("member"),
  geolocation: { ...OFFICE, accuracy: 12 },
  permissions: ["geolocation", "camera"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});
test.describe.configure({ mode: "serial" });

/** A phone that recognises its owner, as Chrome's virtual authenticator. */
async function withPasskeys(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** The key of the entrance screen paired in the first test. */
let screenKey = "";

/** What the entrance screen's QR code holds right now. */
async function entranceLink() {
  const res = await fetch(`${test.info().project.use.baseURL}/api/attendance/display`, {
    headers: { authorization: `Bearer ${screenKey}` },
  });
  return ((await res.json()) as { url: string }).url;
}

async function accessible(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  // Wide tables scroll inside themselves; the page never scrolls sideways.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

test("an Admin sets up the office and its entrance screen @phone-only", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const desk = await browser.newContext({
    baseURL,
    storageState: stateFor("admin"),
    viewport: { width: 1280, height: 800 },
  });
  const admin = await desk.newPage();
  admin.on("dialog", (d) => void d.accept());
  await admin.goto("/admin?section=attendance");
  await expect(admin.getByRole("heading", { name: "Offices" })).toBeVisible();

  // An office needs a real pin; a wrong one is explained in place.
  await admin.getByRole("button", { name: "Add an office" }).click();
  const form = admin.getByRole("dialog", { name: "Add an office" });
  const branch = `Branch ${Date.now()}`;
  await form.getByLabel("Name").fill(branch);
  await form.getByLabel("Pin (latitude, longitude)").fill("Bole road");
  await form.getByRole("button", { name: "Save office" }).click();
  await expect(form.getByText(/Write the pin as latitude, longitude/)).toBeVisible();
  await form.getByLabel("Pin (latitude, longitude)").fill("8.9806, 38.7578");
  await form.getByRole("button", { name: "Save office" }).click();
  await expect(admin.getByRole("button", { name: `Edit ${branch}` })).toBeVisible();
  await admin.getByRole("button", { name: `Archive ${branch}` }).click();
  await expect(admin.getByRole("button", { name: `Restore ${branch}` })).toBeVisible();

  // Pair a screen: its link is shown once, and opens the code without signing in.
  const head = admin.getByRole("listitem").filter({ hasText: "Head office" }).first();
  const door = `Front door ${Date.now()}`;
  const pair = async (label: string) => {
    await head.getByRole("button", { name: "Add an entrance screen" }).click();
    await admin.getByLabel("Name of the screen").fill(label);
    await admin.getByRole("button", { name: "Create link" }).click();
    const url = await admin.getByLabel("Link for the screen").inputValue();
    await accessible(admin);
    await admin.getByRole("button", { name: "Done" }).click();
    return url;
  };
  const url = await pair(door);
  screenKey = url.split("/display/")[1]!;
  const entrance = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1080, height: 1920 },
  });
  const screen = await entrance.newPage();
  await screen.goto(url);
  await expect(screen.getByRole("heading", { name: "Head office" })).toBeVisible();
  const qr = screen.getByRole("img", { name: /Entrance code/ });
  await expect(qr).toHaveJSProperty("complete", true);
  await accessible(screen);
  // The code changes by itself.
  const first = await qr.getAttribute("src");
  await expect.poll(() => qr.getAttribute("src"), { timeout: 35_000 }).not.toBe(first);
  // The Admin sees that the screen is alive.
  await admin.reload();
  await expect(head.getByRole("listitem").filter({ hasText: door })).toContainText("showing codes");

  // A removed screen goes dark.
  const spare = `Spare ${Date.now()}`;
  const spareUrl = await pair(spare);
  await head.getByRole("button", { name: `Remove ${spare}` }).click();
  await expect(head.getByText(spare)).toHaveCount(0);
  await screen.goto(spareUrl);
  await expect(screen.getByRole("heading", { name: "This screen isn’t paired" })).toBeVisible();
  await entrance.close();

  // Rules: out of range is refused with the reason, and a good value is kept.
  await admin.getByLabel("Grace period (minutes)").fill("500");
  await admin.getByRole("button", { name: "Save rules" }).click();
  await expect(
    admin.getByText("The grace period must be between 0 and 120 minutes."),
  ).toBeVisible();
  await admin.getByLabel("Grace period (minutes)").fill("12");
  await admin.getByRole("button", { name: "Save rules" }).click();
  await expect(admin.getByText("Attendance rules saved.")).toBeVisible();
  await admin.reload();
  await expect(admin.getByLabel("Grace period (minutes)")).toHaveValue("12");

  // The month's export is built in the background and offered for download.
  await admin.getByRole("button", { name: "Export", exact: true }).click();
  const file = admin.getByRole("link", { name: /Download attendance-.*xlsx/ }).first();
  await expect(file).toBeVisible({ timeout: 30_000 });
  expect((await admin.request.get((await file.getAttribute("href"))!)).ok()).toBe(true);
  await accessible(admin);

  // The same page on a phone.
  await admin.setViewportSize({ width: 390, height: 844 });
  await accessible(admin);
  await desk.close();
});

test("a working day, for the person and their manager @phone-only", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await withPasskeys(page);

  // Without a phone, the entrance code leads to registering one.
  await page.goto(await entranceLink());
  await expect(page.getByRole("heading", { name: "Register your phone first" })).toBeVisible();
  await page.getByRole("link", { name: "Register my phone" }).click();

  await expect(page.getByRole("heading", { name: "Before your first clock in" })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "I understand and accept" }).click();
  await page.getByLabel("Name of the phone").fill("Daniel’s Pixel");
  await page.getByRole("button", { name: "Register this phone" }).click();
  await expect(page.getByText("Waiting for your manager to approve it.")).toBeVisible();
  await accessible(page);

  // Nothing works until the manager approves it.
  await page.goto(await entranceLink());
  await expect(
    page.getByRole("heading", { name: "Your phone is waiting for approval" }),
  ).toBeVisible();
  // The manager sees it on the review list and approves it there.
  const office = await browser.newContext({
    baseURL,
    storageState: stateFor("manager"),
    viewport: { width: 1280, height: 800 },
  });
  const boss = await office.newPage();
  boss.on("dialog", (d) => void d.accept());
  await boss.goto("/attendance/review");
  await expect(boss.getByText("Daniel’s Pixel")).toBeVisible();
  await accessible(boss);
  await boss.getByRole("button", { name: "Approve Daniel Haile’s phone" }).click();
  await expect(boss.getByText("Nothing is waiting for you.")).toBeVisible();

  // Three kilometres away: refused, with the reason.
  await page.context().setGeolocation({ latitude: 9.04, longitude: 38.7613, accuracy: 12 });
  await page.goto(await entranceLink());
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByText(/outside Head office/)).toBeVisible();

  // At the office with a code that is not the screen's: scan again.
  await page.context().setGeolocation({ ...OFFICE, accuracy: 12 });
  await page.goto((await entranceLink()).replace(/c=.*/, "c=000000"));
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByText(/scan the entrance screen again/)).toBeVisible();

  // Clock in: one tap takes the photo, checks the person and sends the place.
  await page.goto(await entranceLink());
  await expect(page.getByText("Location ready, accurate to 12 m")).toBeVisible();
  await expect(page.getByText(/Camera ready/)).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Clock in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clock in recorded" })).toBeVisible();
  await accessible(page);

  // A vague location is accepted and flagged; the manager compares photos and accepts it.
  await page.context().setGeolocation({ ...OFFICE, accuracy: 150 });
  await page.goto(await entranceLink());
  await page.getByRole("button", { name: "Leave for lunch" }).click();
  await expect(page.getByText(/Your manager may take a look/)).toBeVisible();
  await boss.goto("/attendance/review");
  await expect(boss.getByText("Weak location reading")).toBeVisible();
  await boss.getByRole("button", { name: "Compare photos" }).click();
  await expect(boss.getByRole("img", { name: "Daniel Haile, this punch" })).toBeVisible();
  await expect(boss.getByRole("img", { name: /^Daniel Haile, / })).toHaveCount(2);
  await accessible(boss);
  await boss.getByRole("button", { name: "Accept Daniel Haile’s punch" }).click();
  await expect(boss.getByText("Weak location reading")).toHaveCount(0);

  await page.context().setGeolocation({ ...OFFICE, accuracy: 12 });
  await page.goto(await entranceLink());
  await page.getByRole("button", { name: "Back from lunch" }).click();
  await expect(page.getByRole("heading", { name: "Back from lunch recorded" })).toBeVisible();

  await page.getByRole("link", { name: "See my attendance" }).click();
  await expect(page.getByRole("heading", { name: "At work" })).toBeVisible();
  await accessible(page);

  // The day's details show the photo that was taken.
  await page.getByRole("button", { name: /^Details for/ }).click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "See photo" }).first().click();
  await expect(details.getByRole("img", { name: /Daniel Haile/ })).toHaveJSProperty(
    "complete",
    true,
  );
  expect(
    await details
      .getByRole("img")
      .first()
      .evaluate((i: HTMLImageElement) => i.naturalWidth),
  ).toBeGreaterThan(100);
  await details.getByRole("button", { name: "Close" }).click();

  // A correction: asked for, rejected with a reason, and the answer is shown.
  await page.getByRole("button", { name: "Ask for a correction" }).click();
  const ask = page.getByRole("dialog", { name: "Ask for a correction" });
  await ask.getByLabel("Time").fill("00:01");
  await ask.getByLabel("What happened?").fill("I was here before the screen was on");
  await ask.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("heading", { name: "My correction requests" })).toBeVisible();
  await boss.goto("/attendance/review");
  await boss.getByRole("button", { name: "Reject Daniel Haile’s request" }).click();
  await boss.getByLabel("Why?").fill("The office opens at eight");
  await boss.getByRole("button", { name: "Reject request" }).click();
  await expect(boss.getByText("Nothing is waiting for you.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Answer: The office opens at eight")).toBeVisible();

  // Field work: a permit for today lets the person clock out far from the office.
  await boss.goto("/attendance/team");
  await expect(boss.getByRole("row", { name: /Daniel Haile At work/ })).toBeVisible();
  await accessible(boss);
  await boss.getByRole("button", { name: "Grant a permit" }).click();
  const grant = boss.getByRole("dialog", { name: "Grant a field permit" });
  await grant.getByLabel("Person").selectOption({ label: "Daniel Haile" });
  await grant.getByLabel("Where will they be?").fill("Client visit in Adama");
  await grant.getByRole("button", { name: "Grant permit" }).click();
  await expect(boss.getByText("Client visit in Adama")).toBeVisible();
  await page.context().setGeolocation({ latitude: 8.54, longitude: 39.27, accuracy: 20 });
  await page.reload();
  await page.getByRole("link", { name: "Field work punch" }).click();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(page.getByRole("heading", { name: "Clock out recorded" })).toBeVisible();

  // The board follows, and the person's record opens from it.
  await boss.goto("/attendance/team");
  await expect(boss.getByRole("row", { name: /Daniel Haile Gone home.*field work/ })).toBeVisible();
  await boss.getByRole("link", { name: "Daniel Haile" }).click();
  await expect(boss.getByRole("heading", { name: "Daniel Haile", level: 1 })).toBeVisible();
  await expect(boss.getByRole("row", { name: /Complete · field/ })).toBeVisible();
  await accessible(boss);
  await office.close();
});

test.describe("people without reports", () => {
  test("have no team screens @phone-only", async ({ page }) => {
    for (const path of ["/attendance/team", "/attendance/review"])
      expect((await page.goto(path))?.status(), path).toBe(404);
    await page.goto("/attendance");
    await expect(page.getByRole("link", { name: "Review" })).toHaveCount(0);
  });
});
