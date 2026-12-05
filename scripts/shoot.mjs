import { mkdir } from "fs/promises";
import puppeteer from "puppeteer-core";

const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const dirs = ["/opt/cursor/artifacts", "docs/screenshots"];
await Promise.all(dirs.map((dir) => mkdir(dir, { recursive: true })));

const browser = await puppeteer.launch({
  executablePath: "/usr/local/bin/google-chrome",
  headless: "shell",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });

async function shot(name) {
  for (const dir of dirs) {
    await page.screenshot({ path: `${dir}/${name}`, fullPage: false });
  }
  console.log(name);
}

async function jump(labelPart) {
  await page.waitForSelector("select");
  const value = await page.$$eval("select option", (options, part) => {
    const found = options.find((option) => option.textContent.includes(part));
    return found ? found.value : "";
  }, labelPart);
  if (!value) throw new Error(`No step matching ${labelPart}`);
  await page.select("select", value);
  await new Promise((r) => setTimeout(r, 400));
}

await page.goto(base, { waitUntil: "networkidle0" });
await page.waitForSelector("[data-testid=demo-pin]");
await shot("01-login.png");

for (const key of ["2", "4", "6", "8"]) {
  await page.evaluate((label) => {
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === label);
    button.click();
  }, key);
}
await page.waitForSelector("[data-testid=job-search]");
await new Promise((r) => setTimeout(r, 500));
await shot("02-job-picker.png");

await page.click("[data-testid=job-10482]");
await page.waitForSelector("[data-testid=template-solar-battery]");
await page.evaluate(() => {
  const button = [...document.querySelectorAll("button")].find((el) => el.textContent.includes("Data plates"));
  button.click();
});
await page.waitForSelector("[data-testid=use-inverter-att-inv-plate]", { timeout: 15000 });
await page.click("[data-testid=use-inverter-att-inv-plate]");
await page.click("[data-testid=use-battery-att-bat-plate]");
await page.click("[data-testid=use-panel-att-pan-plate]");
await page.waitForFunction(() => {
  const button = [...document.querySelectorAll("button")].find((el) => el.textContent.includes("Prefill"));
  return button && !button.disabled;
}, { timeout: 15000 });
await shot("03-data-plates.png");

await page.evaluate(() => {
  const button = [...document.querySelectorAll("button")].find((el) => el.textContent.includes("Prefill"));
  button.click();
});
await page.waitForSelector("[data-testid=section-site]", { timeout: 20000 });
await jump("System details");
await page.waitForSelector("[data-testid=source-flag]");
await page.evaluate(() => document.querySelector("[data-testid=source-flag]")?.scrollIntoView({ block: "center" }));
await new Promise((r) => setTimeout(r, 300));
await shot("04-prefilled-sheet.png");

await jump("PV string");
await page.waitForFunction(() => document.body.innerText.includes("Out of range"), { timeout: 10000 });
await page.evaluate(() => {
  const el = [...document.querySelectorAll("p")].find((node) => node.textContent.includes("Out of range"));
  el?.scrollIntoView({ block: "center" });
});
await new Promise((r) => setTimeout(r, 300));
await shot("05-test-results.png");

await jump("Mandatory signage");
await page.waitForFunction(() => document.body.innerText.includes("Needs attention"), { timeout: 20000 });
await page.evaluate(() => {
  const el = [...document.querySelectorAll("p")].find((node) => node.textContent.trim() === "Needs attention");
  el?.scrollIntoView({ block: "center" });
});
await new Promise((r) => setTimeout(r, 400));
await shot("06-signage.png");

await jump("Result, defects");
await page.click("[data-testid=demo-fill]");
await new Promise((r) => setTimeout(r, 300));
await page.click("[data-testid=save-job]");
try {
  await page.waitForSelector("[data-testid=saved-filename]", { timeout: 30000 });
} catch (error) {
  const text = await page.evaluate(() => document.body.innerText.slice(0, 1500));
  console.error(text);
  throw error;
}
await shot("07-saved.png");

const filename = await page.$eval("[data-testid=saved-filename]", (el) => el.textContent.trim());
await page.goto(`${base}/api/files/${filename}`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 800));
await shot("08-pdf.png");

await browser.close();
console.log("filename", filename);
