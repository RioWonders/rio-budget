// Run from the nutrition/ folder:
//   python3 -m http.server 8765 --bind 127.0.0.1 &
//   node tests/e2e-extra.cjs
// Needs Playwright with Chromium. All network APIs (Open Food Facts, USDA,
// Claude) are mocked, so no keys are needed and nothing is billed.
// Extra flows: metric units, past days, copy-yesterday, goal editing, delete + undo, keyboard on pills.
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL || "http://127.0.0.1:8765/";
const results = [];
const errors = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (/Service ?[Ww]orker registration/.test(m.text())) return; if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const sheet = () => page.locator(".sheet-wrap").last();
  const settle = (ms = 400) => page.waitForTimeout(ms);

  await page.goto(BASE);
  await page.waitForSelector(".onboarding");
  // Keyboard: arrow keys move the units pill.
  await sheet().getByRole("radio", { name: /US/ }).focus();
  await page.keyboard.press("ArrowRight");
  await settle(200);
  check("Arrow keys move pill selection", (await sheet().getByRole("radio", { name: /Metric/ }).getAttribute("aria-checked")) === "true");
  check("Focus follows selection", await page.evaluate(() => document.activeElement?.textContent?.includes("Metric")));
  await sheet().getByRole("radio", { name: "Male", exact: true }).click();
  await page.getByLabel("Age").fill("40");
  await page.getByLabel("Height cm").fill("180");
  await page.getByLabel("Weight").fill("85");
  await sheet().getByRole("button", { name: "Next" }).click();
  await settle();
  await sheet().getByRole("button", { name: "Next" }).click();
  await settle();
  await sheet().getByRole("button", { name: "Start tracking" }).click();
  await settle(600);

  const water = await page.locator(".water-btns").innerText();
  check("Metric water buttons", /\+250 ml/.test(water) && /\+500 ml/.test(water), water.replace(/\n/g, " "));

  // Log on yesterday via quick add, then copy to today.
  await page.getByRole("button", { name: "Previous day" }).click();
  await settle();
  const dayTitle = await page.locator(".date-bar, .datebar, .date-nav").first().innerText().catch(() => "");
  check("Previous-day navigation", /Yesterday/i.test(dayTitle), dayTitle.replace(/\n/g, " "));
  await page.locator(".meal", { hasText: "Breakfast" }).getByRole("button", { name: "Add food" }).click().catch(async () => {
    await page.getByRole("button", { name: "Add food" }).first().click();
  });
  await page.getByRole("button", { name: /Quick add/ }).click();
  await settle();
  await sheet().getByLabel("Name (optional)").fill("Oatmeal bowl");
  await sheet().getByLabel("Calories").fill("350");
  await sheet().getByLabel("Protein g").fill("12");
  await sheet().getByRole("radio", { name: "Breakfast" }).click();
  await sheet().getByRole("button", { name: "Add", exact: true }).click();
  await settle(600);
  const yHas = await page.getByText("Oatmeal bowl").count();
  check("Quick add logs to the viewed (past) day", yHas > 0);
  await page.getByRole("button", { name: "Today" }).click();
  await settle(500);
  await page.getByRole("button", { name: /Copy yesterday/ }).first().click();
  await settle(600);
  check("Copy yesterday copies the meal", (await page.getByText("Oatmeal bowl").count()) > 0);

  // Delete with undo.
  await page.getByText("Oatmeal bowl").first().click();
  await settle();
  await sheet().getByRole("button", { name: "Delete" }).click();
  await settle(500);
  check("Delete removes entry", (await page.getByText("Oatmeal bowl").count()) === 0);
  await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
  await settle(600);
  check("Undo restores entry", (await page.getByText("Oatmeal bowl").count()) > 0);

  // Goal editor: manual override.
  await page.goto(BASE + "#settings");
  await settle(500);
  await page.locator(".card", { hasText: "Daily goals" }).getByRole("button", { name: "Edit" }).click();
  await settle();
  await sheet().getByLabel("Calories", { exact: true }).fill("2100");
  await sheet().getByRole("button", { name: "Save goals" }).click();
  await settle(600);
  const goalsText = await page.locator(".goal-grid").innerText();
  check("Manual calorie goal saves", /2,100/.test(goalsText), goalsText.replace(/\n/g, " "));

  // Units switch to US converts display.
  await page.locator(".card", { hasText: "Units" }).getByRole("radio", { name: "US" }).click();
  await settle(500);
  await page.goto(BASE + "#diary");
  await settle(500);
  const water2 = await page.locator(".water-btns").innerText();
  check("Switching to US units updates water buttons", /oz/.test(water2), water2.replace(/\n/g, " "));

  // Food sheet: g/oz conversion keeps the same amount.
  await page.evaluate(async () => {
    const { rememberFood } = await import("./js/state.js");
    await rememberFood({ id: "usda:1", source: "usda", name: "Test rice", brand: "", baseUnit: "g", baseAmount: 100, nutrients: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 }, servings: [{ label: "1 cup (158 g)", amount: 158 }] });
  });
  await page.locator(".fab").click();
  await page.locator(".search-form input").fill("test rice");
  await settle(500);
  await page.locator(".food-row", { hasText: "Test rice" }).click();
  await settle();
  const before = await sheet().locator(".preview-kcal").innerText();
  const sel = sheet().locator("select").first();
  const opts = await sel.locator("option").allTextContents();
  await sel.selectOption({ index: opts.indexOf("g") });
  await settle(200);
  const qtyG = await sheet().locator('input[type=number]').first().inputValue();
  const afterG = await sheet().locator(".preview-kcal").innerText();
  check("Unit change converts amount (1 cup → 158 g)", qtyG === "158" && before === afterG, `${before} → ${qtyG} g, ${afterG}`);

  console.log("\nErrors:", errors.join("\n") || "(none)");
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  await browser.close();
})().catch((e) => {
  console.error("CRASH", e.message.split("\n")[0]);
  console.log("Errors:", errors.join("\n"));
  process.exit(1);
});
