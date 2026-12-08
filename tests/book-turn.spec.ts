import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";

const reviewKey = "local-test-key-for-cookbook-review-only";

test("page follows the gesture, cancels, and leaves normal reading available", async ({ page, baseURL }, info) => {
  const origin = new URL(baseURL!).origin;
  const headers = { origin };
  const request = page.request;
  expect((await request.post(origin + "/api/session", { headers, data: { key: reviewKey } })).ok()).toBe(true);
  expect((await request.put(origin + "/api/settings", {
    headers, data: { name: "Cookbook page-turn test", theme: "terracotta" },
  })).ok()).toBe(true);

  const image = await sharp({ create: { width: 640, height: 420, channels: 3, background: "#7d6450" } }).jpeg().toBuffer();
  const uploaded = await request.post(origin + "/api/media", {
    headers, multipart: { image: { name: "test-dish.jpg", mimeType: "image/jpeg", buffer: image } },
  });
  expect(uploaded.ok()).toBe(true);
  const photo = { ...await uploaded.json(), alt: "Test dish" };
  const nextId = randomUUID();
  const currentId = randomUUID();
  for (const [id, title] of [[nextId, "Apple tart"], [currentId, "Tomatoes with basil"]]) {
    const base = origin + "/api/recipes/" + id;
    const content = {
      title, summary: "Bring to the table just before serving.", yield: "4", duration: "20 min",
      ingredients: ["1 lb tomatoes"],
      method: Array.from({ length: 22 }, (_, i) => `Step ${i + 1}. Mix gently, then taste before seasoning.`),
      photos: [photo], cover: photo.id, source: { credit: "", note: "", photo: null },
    };
    expect((await request.put(base, { headers, data: { expectedRevision: 0, content } })).ok()).toBe(true);
    expect((await request.post(base + "/approve", { headers, data: { expectedRevision: 1 } })).ok()).toBe(true);
  }
  await page.goto("/");
  await page.getByRole("link", { name: "Open book", exact: true }).click();
  const corners = page.getByRole("navigation", { name: "Page corners" });
  const startReading = corners.getByRole("link", { name: "Start reading" });
  await expect(startReading).toBeInViewport();
  await expect(corners.getByText(info.project.name === "desktop" ? "Click or drag a corner" : "Swipe to turn")).toBeVisible();
  await expect(startReading).toHaveAttribute("href", "#book/" + currentId);
  if (info.project.name === "desktop") {
    for (const openInTab of [
      () => startReading.click({ button: "middle" }),
      () => startReading.click({ modifiers: ["ControlOrMeta"] }),
    ]) {
      const [tab] = await Promise.all([page.context().waitForEvent("page"), openInTab()]);
      try {
        await expect(tab).toHaveURL(new RegExp("#book/" + currentId + "$"));
        await expect(tab.getByRole("heading", { name: "Tomatoes with basil" })).toBeVisible();
        await expect(page).toHaveURL(/#book$/);
      } finally {
        await tab.close();
      }
    }
  }
  await startReading.click();
  await expect(page).toHaveURL(new RegExp("#book/" + currentId + "$"));
  const book = page.locator(".book-area");
  await expect(page.getByRole("heading", { name: "Tomatoes with basil" })).toBeVisible();
  const checkbox = page.getByRole("checkbox", { name: "1 lb tomatoes" });
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  const nextGrip = corners.getByRole("link", { name: "Next page" });
  await nextGrip.scrollIntoViewIfNeeded();
  await expect(nextGrip).toBeInViewport();
  const mark = await nextGrip.locator(".grip-fold").boundingBox();
  if (!mark) throw new Error("The next-page fold has no dimensions.");
  const x = mark.x + mark.width / 2;
  const y = mark.y + mark.height / 2;
  const paperMark = () => page.locator('.book-turn-front [data-page-grip="next"] .grip-fold')
    .evaluate(element => { const r = element.getBoundingClientRect(); return r.left + r.width / 2; });

  if (info.project.name === "desktop") {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 55, y, { steps: 4 });
    await expect(book).toHaveAttribute("data-turn", "next");
    const angle = () => book.evaluate(element => Math.abs(parseFloat(element.style.getPropertyValue("--turn-angle"))));
    const firstAngle = await angle();
    expect(Math.abs(await paperMark() - (x - 55))).toBeLessThan(4);
    await page.mouse.move(x - 250, y, { steps: 5 });
    expect(await angle()).toBeGreaterThan(firstAngle);
    if (process.env.COOKBOOK_TURN_EVIDENCE) await page.screenshot({ path: info.outputPath("page-in-hand.png") });
    await page.mouse.move(x - 12, y, { steps: 5 });
    await page.mouse.up();
    await expect(book).not.toHaveAttribute("data-turn", /.+/);
    await expect(page.getByRole("heading", { name: "Tomatoes with basil" })).toBeVisible();

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 250, y, { steps: 7 });
    await page.mouse.up();
  } else {
    const session = await page.context().newCDPSession(page);
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) => {
      await session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    };
    await touch("touchStart", x, y);
    await touch("touchMove", x - 46, y);
    await expect(book).toHaveAttribute("data-turn", "next");
    expect(Math.abs(await paperMark() - (x - 46))).toBeLessThan(5);
    await touch("touchMove", x - 158, y);
    if (process.env.COOKBOOK_TURN_EVIDENCE) {
      const { data } = await session.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(info.outputPath("page-in-hand.png"), Buffer.from(data, "base64"));
    }
    await touch("touchEnd");
    await expect(page.getByRole("heading", { name: "Apple tart" })).toBeVisible();

    await touch("touchStart", x, y + 260);
    await touch("touchMove", x, y + 210);
    await touch("touchMove", x, y + 108);
    await touch("touchEnd");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
    await expect(book).not.toHaveAttribute("data-turn", /.+/);
  }

  await expect(page).toHaveURL(/#book\//);
  await expect(page.getByRole("heading", { name: "Apple tart" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".bound-reader").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("heading", { name: "Tomatoes with basil" })).toBeVisible();
  await expect(checkbox).toBeChecked();
  await expect(book).not.toHaveAttribute("data-turn", /.+/);
  const coverGrip = corners.getByRole("link", { name: "Cover", exact: true });
  await coverGrip.focus();
  await coverGrip.press("Space");
  await expect(startReading).toBeVisible();
  await expect(page).toHaveURL(/#book$/);
  await startReading.press("Enter");
  await expect(page).toHaveURL(new RegExp("#book/" + currentId + "$"));
});
