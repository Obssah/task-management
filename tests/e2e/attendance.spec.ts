/**
 * Attendance (SPEC.md §15) as people use it: a phone with a passkey, a front camera and a
 * location, and the code of the entrance screen. Runs once, in the phone project.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, request, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { codeStep, entranceCode } from "../../src/lib/domain/attendance-code";
import { stateFor, type UserKey } from "./helpers";

const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";
const OFFICE = { latitude: 9.0108, longitude: 38.7613 };

const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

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

/** The link the entrance screen shows right now. */
async function entranceLink() {
  const office = await prisma.office.findFirstOrThrow({ where: { orgId: DEMO_ORG_ID } });
  const code = entranceCode(office.qrSecret, office.id, codeStep(new Date()));
  return `/attendance/punch?o=${office.id}&c=${code}`;
}

async function as(who: UserKey, baseURL: string) {
  return request.newContext({
    baseURL,
    storageState: stateFor(who),
    extraHTTPHeaders: { origin: baseURL },
  });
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

test("from the first notice to clocked in, at lunch and back @phone-only", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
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
  const manager = await as("manager", baseURL!);
  const queue = (await (await manager.get("/api/attendance/review")).json()) as {
    devices: { id: string; person: string }[];
  };
  const phone = queue.devices.find((d) => d.person === "Daniel Haile")!;
  const ok = await manager.post("/api/attendance/review", {
    data: { step: "device", id: phone.id, approve: true },
  });
  expect(ok.status()).toBe(200);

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

  for (const [button, heading] of [
    ["Leave for lunch", "Leave for lunch recorded"],
    ["Back from lunch", "Back from lunch recorded"],
  ] as const) {
    await page.goto(await entranceLink());
    await page.getByRole("button", { name: button }).click();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }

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
  await manager.dispose();
});
