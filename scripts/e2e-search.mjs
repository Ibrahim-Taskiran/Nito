// E2E for library-wide search: words that only exist inside PDF text are found once the background index
// is built, and a hit opens the reader at its page with the match in the search bar. Desktop and a 390 px phone.
// Needs `npm run dev` (or NITO_URL).
import { chromium } from "@playwright/test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

const url = process.env.NITO_URL ?? "http://localhost:1420";
const fixtures = [
  ...readdirSync("tests/fixtures").filter((f) => f.endsWith(".pdf")).map((f) => resolve("tests/fixtures", f)),
  resolve("tests/fixtures/notes/Hafta 5_Uzun Belge.pdf"),
];
const browser = await chromium.launch({ channel: process.env.NITO_BROWSER ?? "msedge" });
const errors = [];
let page;
const fail = async (msg) => {
  await page?.screenshot({ path: "docs/screenshots/e2e-search-fail.png" }).catch(() => {});
  console.error("FAIL:", msg, errors.join("\n"));
  process.exit(1);
};
const check = (ok, msg) => (ok ? console.log("ok:", msg) : fail(msg));

async function start(options) {
  page = await browser.newPage(options);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDF ekle" }).click();
  await (await chooser).setFiles(fixtures);
  await page.getByRole("status").waitFor();
  await page.getByRole("button", { name: "Tamam" }).click().catch(() => {});
  return page;
}

/** Types into the TopBar box (replacing its text). */
async function query(text) {
  const box = page.getByRole("searchbox", { name: "Ara" });
  await box.fill(text);
  return box;
}

/** The PDF-content hit for a document and page; waits for the background index. */
const pageHit = (doc, n) =>
  page.getByRole("region", { name: "PDF içeriği" }).getByRole("button").filter({ hasText: new RegExp(`${doc}.* · s\\. ${n}\\b`) });

// ---- Desktop
await start({ viewport: { width: 1280, height: 800 } });
const box = await query("kapsulleme");
check((await page.locator("article.card").count()) === 0, "title filter alone finds nothing for 'kapsulleme'");
check(await page.getByRole("button", { name: /her yerde ara/ }).isVisible(), "library offers 'her yerde ara'");
await box.press("Enter");
await page.getByRole("heading", { name: "Arama", level: 1 }).waitFor({ timeout: 10000 }).catch(() => fail("search view did not open"));
await pageHit("Protokoller", 1).waitFor({ timeout: 30000 }).catch(() => fail("PDF text hit for 'kapsulleme' not found"));
check((await pageHit("Protokoller", 1).locator("mark").first().textContent())?.toLowerCase() === "kapsulleme", "match is marked in the snippet");
check(!(await page.getByText(/Dizin hazırlanıyor/).isVisible()), "index finished");

// Title hits still come with the content: "protokol" finds the document by name and its text.
await query("protokol");
await page.getByRole("region", { name: "Belgeler" }).getByRole("button", { name: /Protokoller/ }).waitFor({ timeout: 5000 })
  .catch(() => fail("title hit for 'protokol'"));
check(true, "document title hit");

// A word on page 3 of a 3-page PDF opens the reader at page 3 with the match in its search bar.
await query("sayfa 3");
await pageHit("Uzun Belge", 3).waitFor({ timeout: 5000 }).catch(() => fail("hit for 'sayfa 3'"));
check((await pageHit("Uzun Belge", 1).count()) === 0, "phrase search does not list page 1");
await page.screenshot({ path: "docs/screenshots/search-light.png" });
await pageHit("Uzun Belge", 3).click();
await page.waitForFunction(() => document.querySelector(".pages")?.textContent?.trim().startsWith("3 /"), null, { timeout: 15000 })
  .catch(() => fail("reader did not open at page 3"));
check(true, "hit opens the reader at page 3");
check((await page.getByPlaceholder("PDF'te ara…").inputValue()).toLowerCase() === "sayfa 3", "reader search bar holds the query");
await page.locator('[data-page="3"] .found').first().waitFor({ timeout: 5000 }).catch(() => fail("match not highlighted on the page"));
check(true, "match highlighted in the reader");
await page.close();

// ---- Phone, 390 px
await start({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const pbox = await query("kapsulleme");
await pbox.press("Enter");
await pageHit("Protokoller", 1).waitFor({ timeout: 30000 }).catch(() => fail("phone: PDF text hit not found"));
const hb = await pageHit("Protokoller", 1).boundingBox();
check(hb.height >= 40 && hb.x >= 0 && hb.x + hb.width <= 390, `phone: hit fits and is tall enough (${Math.round(hb.width)}x${Math.round(hb.height)})`);
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "phone: no horizontal scroll");
const close = await page.getByRole("button", { name: "Aramayı kapat" }).boundingBox();
check(close.width >= 40 && close.height >= 40, "phone: close button hit area");
await page.screenshot({ path: "docs/screenshots/search-phone-light.png" });
await pageHit("Protokoller", 1).tap();
await page.waitForFunction(() => document.querySelector(".pages")?.textContent?.trim().startsWith("1 /"), null, { timeout: 15000 })
  .catch(() => fail("phone: reader did not open"));
check(true, "phone: hit opens the reader");

await browser.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("e2e-search: all passed");
