// Run from the nutrition/ folder:
//   python3 -m http.server 8765 --bind 127.0.0.1 &
//   node tests/e2e-main.cjs
// Needs Playwright with Chromium. All network APIs (Open Food Facts, USDA,
// Claude) are mocked, so no keys are needed and nothing is billed.
// End-to-end walk-through of the nutrition app with mocked network APIs.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765/";
const OUT = path.join(__dirname, "output");
fs.mkdirSync(OUT, { recursive: true });

// ---------- mock data ----------
const FOUND_UPC = "012345678905"; // valid UPC-A check digit
const MISSING_UPC = "036000291452";

const offProduct = {
  code: "0012345678905",
  product_name: "Crunchy Granola Bar",
  brands: "Test Brand",
  quantity: "6 x 42 g",
  product_quantity: 252,
  product_quantity_unit: "g",
  serving_size: "1 bar (42 g)",
  serving_quantity: 42,
  nutriments: {
    "energy-kcal_100g": 452, proteins_100g: 7.1, carbohydrates_100g: 69, fat_100g: 16.7, fiber_100g: 4.8,
    sugars_100g: 28.6, "saturated-fat_100g": 2.4, sodium_100g: 0.31, salt_100g: 0.78,
  },
};

const fdcBanana = {
  fdcId: 1105314, description: "Bananas, ripe and slightly ripe, raw", dataType: "Foundation",
  foodNutrients: [
    { nutrientId: 2047, nutrientNumber: "957", unitName: "KCAL", value: 97 },
    { nutrientId: 1003, nutrientNumber: "203", unitName: "G", value: 0.74 },
    { nutrientId: 1004, nutrientNumber: "204", unitName: "G", value: 0.29 },
    { nutrientId: 1005, nutrientNumber: "205", unitName: "G", value: 23 },
    { nutrientId: 1079, nutrientNumber: "291", unitName: "G", value: 1.7 },
    { nutrientId: 1092, nutrientNumber: "306", unitName: "MG", value: 326 },
  ],
};
const fdcBananaDetail = {
  ...fdcBanana,
  foodNutrients: fdcBanana.foodNutrients.map((r) => ({ nutrient: { id: r.nutrientId, number: r.nutrientNumber, unitName: r.unitName }, amount: r.value })),
  foodPortions: [
    { gramWeight: 118, amount: 1, measureUnit: { name: "undetermined" }, modifier: "medium (7\" to 7-7/8\" long)" },
    { gramWeight: 150, amount: 1, measureUnit: { name: "cup" }, modifier: "sliced" },
  ],
};

const aiText = {
  items: [
    { name: "Scrambled eggs", portion: "2 large eggs (100 g)", grams: 100, kcal: 148, protein_g: 10, carbs_g: 1.6, fat_g: 11, fiber_g: 0, sugar_g: 1.4, sat_fat_g: 3.3, sodium_mg: 145, potassium_mg: 138, calcium_mg: 56, iron_mg: 1.2, confidence: "high" },
    { name: "Sourdough toast", portion: "1 slice (50 g)", grams: 50, kcal: 135, protein_g: 5.5, carbs_g: 26, fat_g: 0.9, fiber_g: 1.2, sugar_g: 1.1, sat_fat_g: 0.2, sodium_mg: 300, potassium_mg: 60, calcium_mg: 20, iron_mg: 1.6, confidence: "medium" },
    { name: "Oat milk latte", portion: "12 fl oz (355 ml)", grams: null, kcal: 160, protein_g: 4, carbs_g: 20, fat_g: 7, fiber_g: 1, sugar_g: 10, sat_fat_g: 0.7, sodium_mg: 150, potassium_mg: 300, calcium_mg: 350, iron_mg: 0.8, confidence: "medium" },
  ],
  notes: "Butter used to cook the eggs isn't included; add about 100 kcal per tablespoon.",
};
const aiMeal = {
  items: [
    { name: "Grilled chicken breast", portion: "about 5 oz (140 g)", grams: 140, kcal: 231, protein_g: 43, carbs_g: 0, fat_g: 5, fiber_g: 0, sugar_g: 0, sat_fat_g: 1.4, sodium_mg: 104, potassium_mg: 358, calcium_mg: 21, iron_mg: 1.5, confidence: "medium" },
    { name: "White rice", portion: "about 1 cup (160 g)", grams: 160, kcal: 208, protein_g: 4.3, carbs_g: 45, fat_g: 0.4, fiber_g: 0.6, sugar_g: 0.1, sat_fat_g: 0.1, sodium_mg: 2, potassium_mg: 55, calcium_mg: 16, iron_mg: 1.9, confidence: "medium" },
    { name: "Steamed broccoli", portion: "about 1 cup (90 g)", grams: 90, kcal: 31, protein_g: 2.1, carbs_g: 6.3, fat_g: 0.3, fiber_g: 3, sugar_g: 1.4, sat_fat_g: 0, sodium_mg: 37, potassium_mg: 263, calcium_mg: 36, iron_mg: 0.6, confidence: "high" },
  ],
  notes: "Rice portion is the biggest uncertainty; any oil on the chicken would add more.",
};
const aiLabel = {
  legible: true, product_name: "Sparkling Lime Water", brand: "Fizz Co", serving_description: "1 can (355 ml)",
  serving_grams: null, serving_ml: 355, servings_per_container: 1,
  per_serving: { kcal: 10, protein_g: 0, carbs_g: 2, fat_g: 0, fiber_g: null, sugar_g: 2, added_sugar_g: 2, sat_fat_g: 0, trans_fat_g: 0, cholesterol_mg: 0, sodium_mg: 15, potassium_mg: null, calcium_mg: null, iron_mg: null, vit_d_ug: null },
  notes: "",
};

const calls = { anthropic: [], off: [], usda: [] };

function cors(extra = {}) {
  return { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS", ...extra };
}

async function installMocks(ctx) {
  await ctx.route("https://world.openfoodfacts.org/**", async (route) => {
    const url = new URL(route.request().url());
    calls.off.push(url.pathname);
    const m = url.pathname.match(/\/api\/v2\/product\/(\d+)\.json/);
    if (m) {
      if (m[1] === FOUND_UPC || m[1] === "0" + FOUND_UPC) return route.fulfill({ status: 200, headers: cors(), contentType: "application/json", body: JSON.stringify({ status: 1, product: offProduct }) });
      return route.fulfill({ status: 404, headers: cors(), contentType: "application/json", body: JSON.stringify({ status: 0, status_verbose: "product not found" }) });
    }
    return route.fulfill({ status: 200, headers: cors(), contentType: "application/json", body: JSON.stringify({ products: [] }) });
  });
  await ctx.route("https://search.openfoodfacts.org/**", async (route) => {
    calls.off.push("search");
    const q = new URL(route.request().url()).searchParams.get("q");
    const hits = /banana/i.test(q)
      ? [{ code: "0099999999991", product_name: "Banana Chips", brands: ["Snack Co"], serving_size: "1 oz (28 g)", serving_quantity: 28, nutriments: { "energy-kcal_100g": 519, proteins_100g: 2.3, carbohydrates_100g: 58, fat_100g: 33.6 } },
         { code: "0099999999992", product_name: "No Data Product", brands: ["X"], nutriments: {} }]
      : [];
    return route.fulfill({ status: 200, headers: cors(), contentType: "application/json", body: JSON.stringify({ hits }) });
  });
  await ctx.route("https://api.nal.usda.gov/**", async (route) => {
    const url = new URL(route.request().url());
    calls.usda.push(url.pathname + url.search.replace(/api_key=[^&]+/, "api_key=…"));
    if (url.pathname.endsWith("/foods/search")) {
      const q = url.searchParams.get("query");
      const foods = /banana/i.test(q) && !/Branded/.test(url.searchParams.get("dataType")) ? [fdcBanana] : [];
      return route.fulfill({ status: 200, headers: cors(), contentType: "application/json", body: JSON.stringify({ foods }) });
    }
    if (url.pathname.endsWith("/food/1105314")) return route.fulfill({ status: 200, headers: cors(), contentType: "application/json", body: JSON.stringify(fdcBananaDetail) });
    return route.fulfill({ status: 404, headers: cors(), body: "{}" });
  });
  await ctx.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors() });
    const body = JSON.parse(req.postData() || "{}");
    calls.anthropic.push({ url: req.url(), headers: req.headers(), body });
    const schemaText = JSON.stringify(body.output_config?.format || {});
    const userText = JSON.stringify(body.messages?.[0]?.content || []);
    let out;
    if (schemaText.includes("legible")) out = aiLabel;
    else if (userText.includes("1 medium banana")) out = { items: [{ ...aiText.items[0], name: "Banana", portion: "1 medium (118 g)", grams: 118, kcal: 105 }], notes: "" };
    else if (userText.includes("<description>")) out = aiText;
    else out = aiMeal;
    await new Promise((r) => setTimeout(r, 400));
    return route.fulfill({
      status: 200,
      headers: cors({ "request-id": "req_test" }),
      contentType: "application/json",
      body: JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 300 } }),
    });
  });
}

// ---------- EAN-13 barcode image ----------
function ean13Svg(code13) {
  const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
  const R = L.map((s) => s.split("").map((b) => (b === "1" ? "0" : "1")).join(""));
  const PAR = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
  const d = code13.split("").map(Number);
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (PAR[d[0]][i - 1] === "L" ? L : G)[d[i]];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[d[i]];
  bits += "101";
  const m = 4, quiet = 12 * m;
  const w = bits.length * m + quiet * 2;
  let rects = "";
  for (let i = 0; i < bits.length; i++) if (bits[i] === "1") rects += `<rect x="${quiet + i * m}" y="20" width="${m}" height="200" fill="#000"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="260"><rect width="100%" height="100%" fill="#fff"/>${rects}</svg>`;
}

// ---------- helpers ----------
const errors = [];
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

(async () => {
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });

  // Barcode photo, rendered from SVG.
  const tmp = await browser.newPage({ viewport: { width: 520, height: 300 } });
  await tmp.setContent(`<body style="margin:0;background:#fff">${ean13Svg("0" + FOUND_UPC)}</body>`);
  const barcodePng = await tmp.screenshot();
  fs.writeFileSync(path.join(OUT, "barcode.png"), barcodePng);
  await tmp.close();
  const mealPng = fs.readFileSync(path.join(__dirname, "..", "icons", "icon-512.png"));

  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    serviceWorkers: "block", permissions: ["camera"], acceptDownloads: true,
  });
  await installMocks(ctx);
  const page = await ctx.newPage();
  page.on("console", (m) => { if (/Service ?[Ww]orker registration/.test(m.text())) return; if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const shot = async (name) => {
    await page.evaluate(() => document.getElementById("toast")?.style.setProperty("visibility", "hidden"));
    await page.screenshot({ path: path.join(OUT, name + ".png") });
    await page.evaluate(() => document.getElementById("toast")?.style.removeProperty("visibility"));
  };
  const sheet = () => page.locator(".sheet-wrap").last();
  const waitSheetGone = async () => page.waitForFunction(() => !document.querySelector(".sheet-wrap"), null, { timeout: 5000 }).catch(() => {});
  const settle = (ms = 350) => page.waitForTimeout(ms);

  await page.goto(BASE);
  await page.waitForSelector(".sheet-title");

  // ---- Onboarding ----
  await sheet().getByRole("radio", { name: "Female" }).click();
  await page.getByLabel("Age").fill("34");
  await page.getByLabel("Height feet").fill("5");
  await page.getByLabel("Height inches").fill("5");
  await page.getByLabel("Weight").fill("150");
  await shot("01-onboarding-body");
  await sheet().getByRole("button", { name: "Next" }).click();
  await settle();
  await page.locator('input[name="activity"][value="light"]').check();
  const goalSel = page.getByLabel("Goal");
  const goalOptions = await goalSel.locator("option").allTextContents();
  const loseIdx = goalOptions.findIndex((t) => /lose/i.test(t));
  if (loseIdx >= 0) await goalSel.selectOption(String(loseIdx));
  await shot("02-onboarding-activity");
  await sheet().getByRole("button", { name: "Next" }).click();
  await settle();
  const planText = await page.locator(".plan-kcal").innerText();
  check("Onboarding computes a calorie target", /\d/.test(planText), planText.replace(/\s+/g, " "));
  await shot("03-onboarding-plan");
  await sheet().getByRole("button", { name: "Start tracking" }).click();
  await waitSheetGone();
  await settle(500);
  await shot("04-diary-empty");

  // ---- Search USDA + OFF ----
  await page.locator(".fab").click();
  await page.waitForSelector(".search-form input");
  await page.locator(".search-form input").fill("banana");
  await page.locator(".search-form button[type=submit]").click();
  await page.waitForSelector(".food-row >> text=Bananas", { timeout: 8000 });
  await page.waitForSelector(".food-row >> text=Banana Chips", { timeout: 8000 });
  const offRows = await page.locator(".food-row").allInnerTexts();
  check("Search shows USDA + Open Food Facts results", offRows.some((t) => /Bananas, Ripe/i.test(t) || /Bananas, ripe/.test(t)) && offRows.some((t) => /Banana Chips/.test(t)));
  check("Products without nutrition data are hidden", !offRows.some((t) => /No Data Product/.test(t)));
  await shot("05-search-results");
  await page.locator(".food-row", { hasText: "Bananas" }).first().click();
  await page.waitForTimeout(800); // USDA detail (portions) loads lazily
  const unitSel = sheet().locator("select").first();
  const unitOpts = await unitSel.locator("option").allTextContents();
  check("USDA household portions load", unitOpts.some((t) => /^1 medium \(118 g\)$/.test(t)), unitOpts.join(" | "));
  const mediumIdx = unitOpts.findIndex((t) => /medium/.test(t));
  if (mediumIdx >= 0) await unitSel.selectOption({ index: mediumIdx });
  await settle();
  await shot("06-food-detail");
  await sheet().locator(".sheet-footer .btn-primary").click();
  await waitSheetGone();
  await settle(500);

  // ---- Water ----
  const waterBtns = page.locator(".btn-water");
  await waterBtns.first().click();
  await settle(300);
  await waterBtns.nth(1).click();
  await settle(500);
  const waterAmt = await page.locator(".water-amt").innerText();
  check("Water logs from one-tap buttons", /24\.9|25/.test(waterAmt), waterAmt);

  // ---- Weight ----
  await page.getByRole("button", { name: /weight|weigh/i }).first().click();
  await page.waitForSelector(".sheet-wrap input");
  await sheet().locator("input").fill("150.4");
  await sheet().getByRole("button", { name: "Save" }).click();
  await waitSheetGone();
  await settle(400);

  // ---- AI without key → points to Settings ----
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Describe it/ }).click();
  await settle();
  check("AI without key prompts for Settings", await sheet().getByRole("button", { name: "Open Settings" }).isVisible());
  await sheet().getByRole("button", { name: "Open Settings" }).click();
  await settle(600);
  check("Navigates to Settings", (await page.evaluate(() => location.hash)) === "#settings");

  // ---- Settings: API key + test ----
  await page.getByLabel("Claude API key").fill("sk-ant-test-key");
  await page.getByLabel("Claude API key").press("Tab");
  await settle(400);
  await page.getByRole("button", { name: "Test key" }).click();
  await page.waitForSelector(".ok-text, .error", { timeout: 15000 });
  const testMsg = await page.locator(".ok-text, .card .error").first().innerText();
  check("Test key round-trips to Claude (mocked)", /Working/.test(testMsg), testMsg);
  const firstCall = calls.anthropic[0];
  if (firstCall) {
    check("Request sends key + browser-access header", firstCall.headers["authorization"] === "Bearer sk-ant-test-key" && firstCall.headers["anthropic-dangerous-direct-browser-access"] === "true");
    check("Request uses structured output + chosen model", firstCall.body.model === "claude-opus-5-5" && firstCall.body.output_config?.format?.type === "json_schema", `model=${firstCall.body.model} format=${firstCall.body.output_config?.format?.type}`);
    check("Request enables server-side fallbacks", firstCall.body.fallbacks === "default" && /server-side-fallback/.test(firstCall.headers["anthropic-beta"] || ""), `beta=${firstCall.headers["anthropic-beta"]}`);
  }
  await shot("07-settings");

  // ---- AI: describe it ----
  await page.goto(BASE + "#diary");
  await settle(500);
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Describe it/ }).click();
  await sheet().locator("textarea").fill("2 scrambled eggs, a slice of sourdough toast, and an oat milk latte");
  await sheet().getByRole("button", { name: /Estimate nutrition/ }).click();
  await page.waitForSelector(".ai-item", { timeout: 15000 });
  check("Text AI returns reviewable items", (await page.locator(".ai-item").count()) === 3);
  await sheet().getByLabel("Portion multiplier for Sourdough toast").selectOption("2");
  await settle();
  await shot("08-ai-text-review");
  const addTxt = await sheet().locator(".sheet-footer .btn-primary").innerText();
  check("Add button counts selected items", /Add 3 items/.test(addTxt), addTxt);
  await sheet().locator(".sheet-footer .btn-primary").click();
  await waitSheetGone();
  await settle(500);

  // ---- AI: meal photo ----
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Snap a meal/ }).click();
  await sheet().locator('input[type=file]:not([capture])').setInputFiles({ name: "meal.png", mimeType: "image/png", buffer: mealPng });
  await page.waitForSelector(".ai-preview img", { timeout: 5000 });
  await sheet().getByRole("button", { name: /Estimate nutrition/ }).click();
  await page.waitForSelector(".ai-item", { timeout: 15000 });
  const imgCall = calls.anthropic[calls.anthropic.length - 1];
  check("Photo is sent as a JPEG image block", imgCall?.body?.messages?.[0]?.content?.[0]?.type === "image" && imgCall.body.messages[0].content[0].source.media_type === "image/jpeg");
  await sheet().getByLabel("Include Steamed broccoli").uncheck();
  await sheet().getByRole("radio", { name: "Dinner" }).click();
  await settle();
  await shot("09-ai-meal-review");
  await sheet().locator(".sheet-footer .btn-primary").click();
  await waitSheetGone();
  await settle(500);

  // ---- Barcode: photo decode (ZXing WASM) ----
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Scan barcode/ }).click();
  await settle(1200);
  const scanStatus = await page.locator(".scan-status").innerText();
  check("Live camera starts (fake device)", /Point the camera/.test(scanStatus), scanStatus);
  await shot("10-scanner");
  await sheet().locator('input[type=file]').setInputFiles({ name: "barcode.png", mimeType: "image/png", buffer: barcodePng });
  try {
    await page.waitForSelector(".sheet-title >> text=Crunchy Granola Bar", { timeout: 15000 });
    check("Barcode photo decodes and finds product (OFF)", true);
    await shot("11-barcode-product");
    await sheet().locator(".sheet-footer .btn-primary").click();
    await waitSheetGone();
  } catch {
    check("Barcode photo decodes and finds product (OFF)", false, await page.locator(".scan-status").innerText());
    await page.keyboard.press("Escape");
  }
  await settle(500);

  // ---- Barcode: not found → AI label ----
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Scan barcode/ }).click();
  await settle(600);
  await page.getByLabel("Barcode number").fill(MISSING_UPC);
  await sheet().getByRole("button", { name: "Look up" }).click();
  await page.waitForSelector("text=Not in the food databases yet", { timeout: 10000 });
  await shot("12-barcode-not-found");
  check("Unknown barcode checks OFF and USDA", calls.usda.some((u) => /Branded/.test(decodeURIComponent(u)) && u.includes(MISSING_UPC)));
  await sheet().getByRole("button", { name: /Read the label with AI/ }).click();
  await settle();
  await sheet().locator('input[type=file]:not([capture])').setInputFiles({ name: "label.png", mimeType: "image/png", buffer: mealPng });
  await page.waitForSelector(".ai-preview img");
  await sheet().getByRole("button", { name: /Read label/ }).click();
  await page.waitForSelector(".sheet-title >> text=Sparkling Lime Water", { timeout: 15000 });
  check("AI label read creates a food", true);
  await shot("13-label-food");
  await sheet().locator(".sheet-footer .btn-primary").click();
  await waitSheetGone();
  await settle(400);
  // Re-scan same barcode → instant from saved foods
  const anthropicBefore = calls.anthropic.length, offBefore = calls.off.length;
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Scan barcode/ }).click();
  await settle(500);
  await page.getByLabel("Barcode number").fill(MISSING_UPC);
  await sheet().getByRole("button", { name: "Look up" }).click();
  await page.waitForSelector(".sheet-title >> text=Sparkling Lime Water", { timeout: 5000 });
  check("Re-scan of AI-read barcode is instant (no network)", calls.anthropic.length === anthropicBefore && calls.off.length === offBefore);
  await page.keyboard.press("Escape");
  await settle(400);

  // ---- Quick add ----
  await page.locator(".fab").click();
  await page.getByRole("button", { name: /Quick add/ }).click();
  await settle();
  await sheet().getByLabel("Calories").fill("220");
  await sheet().getByRole("radio", { name: "Snacks" }).click();
  await sheet().getByRole("button", { name: "Add", exact: true }).click();
  await waitSheetGone();
  await settle(500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("14-diary-filled");
  await page.evaluate(() => window.scrollTo(0, 99999));
  await settle(200);
  await shot("15-diary-meals");
  const kcalShown = await page.locator(".summary").innerText().catch(() => "");
  check("Diary summary renders", kcalShown.length > 0);

  // ---- Edit entry ----
  await page.locator(".entry", { hasText: "Crunchy Granola Bar" }).first().click().catch(async () => {
    await page.getByText("Crunchy Granola Bar").first().click();
  });
  await settle();
  check("Tapping an entry opens it for editing", await sheet().getByRole("button", { name: "Save" }).isVisible());
  await page.keyboard.press("Escape");
  await settle(300);

  // ---- Seed history for Trends ----
  await page.evaluate(async () => {
    const db = await import("./js/db.js");
    const dates = await import("./js/dates.js");
    const today = dates.todayKey();
    const entries = [], water = [], weights = [];
    let kg = 69.5;
    for (let i = 1; i <= 75; i++) {
      if (i % 9 === 4) continue; // some unlogged days
      const date = dates.addDays(today, -i);
      const kcal = 1550 + Math.round(Math.sin(i * 1.3) * 260 + (i % 5) * 40);
      entries.push({ id: db.uid(), date, meal: "lunch", name: "Seeded day", brand: "", foodId: null, qty: 1, unitLabel: "day", nutrients: { kcal, protein: 70 + (i % 7) * 6, carbs: kcal * 0.45 / 4, fat: kcal * 0.3 / 9, fiber: 18 + (i % 6) * 2, sodium: 1800 + (i % 4) * 300, sugar: 40, satFat: 16, potassium: 2600, calcium: 800, iron: 12 }, createdAt: Date.now() - i * 864e5 });
      water.push({ id: db.uid(), date, ml: 1500 + (i % 5) * 300, createdAt: Date.now() - i * 864e5 });
      if (i % 2 === 0) { kg += 0.03 + (Math.sin(i) * 0.25); weights.push({ date, kg: Math.round((kg + 0.0) * 10) / 10 }); }
    }
    await db.bulkPut("entries", entries);
    await db.bulkPut("water", water);
    await db.bulkPut("weights", weights);
  });

  await page.goto(BASE + "#trends");
  await page.waitForSelector(".view-trends");
  await settle(800);
  await page.getByRole("radio", { name: "30D" }).or(page.getByRole("button", { name: "30D" })).first().click();
  await settle(600);
  await shot("16-trends-top");
  // tooltip on hover
  const band = page.locator(".viz-hit").nth(10);
  if (await band.count()) {
    await band.hover();
    await settle(200);
    check("Chart tooltip appears on hover", await page.locator(".viz-tip").first().isVisible().catch(() => false));
    await shot("17-trends-tooltip");
  } else check("Chart has hover targets", false);
  await page.evaluate(() => window.scrollTo(0, 1400));
  await settle(300);
  await shot("18-trends-weight");
  await page.evaluate(() => window.scrollTo(0, 99999));
  await settle(300);
  await shot("19-trends-nutrients");
  const tableBtn = page.getByRole("button", { name: /Table/ }).first();
  if (await tableBtn.count()) {
    await tableBtn.click();
    await settle(200);
    check("Chart table view toggles", (await page.locator("table").count()) > 0);
  }
  for (const r of ["7D", "90D", "1Y"]) {
    await page.getByRole("radio", { name: r, exact: true }).or(page.getByRole("button", { name: r, exact: true })).first().click();
    await settle(400);
  }
  check("Trends ranges render without errors", !(await page.locator("text=Something went wrong").count()));

  // ---- Foods tab ----
  await page.goto(BASE + "#foods");
  await settle(600);
  await shot("20-foods");
  check("Foods tab lists saved foods", (await page.locator(".food-row, .food-item").count()) > 0);

  // ---- Export / wipe / import ----
  await page.goto(BASE + "#settings");
  await settle(500);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export backup/ }).click()]);
  const backupPath = path.join(OUT, "backup.json");
  await dl.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
  const backupStr = JSON.stringify(backup);
  check("Backup contains data", (backup.entries?.length || 0) > 50, `entries=${backup.entries?.length}`);
  check("Backup excludes API keys", !backupStr.includes("sk-ant-test-key"));
  const [csvDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /spreadsheet/ }).click()]);
  const csv = fs.readFileSync(await csvDl.path(), "utf8");
  check("CSV export has header + rows", csv.split("\n").length > 50 && csv.startsWith("date,meal,food"));

  await page.getByRole("button", { name: /Delete all data/ }).click();
  await sheet().getByRole("button", { name: "Delete everything" }).click();
  await settle(1200);
  check("After delete-all, setup opens on Diary", (await page.evaluate(() => location.hash)) === "#diary" && (await page.locator(".onboarding").count()) > 0);
  await page.locator(".onboarding").getByRole("button", { name: "Skip for now" }).click();
  await settle(400);
  await page.goto(BASE + "#settings");
  await settle(500);
  await page.locator('input[type=file][accept*="json"]').setInputFiles(backupPath);
  await sheet().getByRole("button", { name: "Import" }).click();
  await settle(1000);
  const counts = await page.evaluate(async () => {
    const db = await import("./js/db.js");
    return { entries: (await db.all("entries")).length, foods: (await db.all("foods")).length, weights: (await db.all("weights")).length };
  });
  check("Import restores data", counts.entries === backup.entries.length, JSON.stringify(counts));

  // ---- Dark mode ----
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(BASE + "#diary");
  await settle(700);
  await shot("21-diary-dark");
  await page.goto(BASE + "#trends");
  await settle(900);
  await shot("22-trends-dark");

  // ---- Offline: service worker ----
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => errors.push("sw-page pageerror: " + e.message));
  await p2.goto(BASE);
  await p2.evaluate(() => navigator.serviceWorker.ready);
  await p2.waitForTimeout(1500);
  await ctx2.setOffline(true);
  await p2.reload();
  await p2.waitForTimeout(1500);
  check("Works offline after first visit", (await p2.locator(".sheet-title, .view").count()) > 0);
  await ctx2.close();

  console.log("\nConsole errors/warnings:\n" + (errors.join("\n") || "(none)"));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
  console.log("USDA calls:", calls.usda.length, "OFF calls:", calls.off.length, "Claude calls:", calls.anthropic.length);
  await browser.close();
})().catch((e) => {
  console.error("TEST CRASHED:", e);
  console.log("\nConsole errors so far:\n" + errors.join("\n"));
  process.exit(1);
});
