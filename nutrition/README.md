# Rio's Nutrition

A calorie, nutrition and water tracker that runs in your phone's browser and installs to the home screen like an app. No account, no subscription, no ads. Your diary stays on your phone.

## What it does

- **Diary**: calories left, protein, carbs, fat and fiber for the day, with breakfast, lunch, dinner and snacks. Tap an entry to change or delete it (with Undo). "Copy yesterday" re-logs a meal in one tap.
- **Add food** (the green + button):
  - **Search**: generic foods from USDA FoodData Central, packaged and branded foods from Open Food Facts, and your own foods.
  - **Scan barcode**: live camera scanning, or a photo of the barcode, or type the number. Looks in Open Food Facts first, then USDA's US branded foods.
  - **Barcode not found**: photograph the Nutrition Facts panel and Claude reads it. The product is saved with its barcode, so the next scan is instant and free.
  - **Snap a meal** (AI): photo of a plate. Claude lists each food with a portion estimate; you review, untick or scale (× 0.5 to × 2) before anything is logged.
  - **Describe it** (AI): type what you ate in plain words.
  - **Quick add**: just calories (and macros if you know them).
  - **Create food**: your own recipes and products.
- **Water**: one-tap buttons (8 oz / 16.9 oz bottle, or 250 / 500 ml), custom amounts, editable history.
- **Weight**: daily weigh-ins with a smoothed trend line.
- **Trends** (7 days to 1 year): average calories and protein, days logged, streak, daily or weekly bars against your goal, macro split, nutrients vs. daily values, and an estimate of what you actually burn based on your intake and weight trend (after about 4 weeks of data). Every chart has a Table view.
- **Goals**: set up from age, height, weight, activity and goal using the Mifflin-St Jeor equation, or type your own numbers.
- **Your data**: export a full backup (JSON), export your diary as a spreadsheet (CSV), import a backup, delete everything.
- Works offline for everything except searching, barcode lookups and AI. Light and dark mode follow your phone.

## Open it on your phone

Once this folder is on the `main` branch and GitHub Pages is turned on for the repository (Settings → Pages → Deploy from branch → `main`, `/ (root)`), the app is at:

`https://riowonders.github.io/rio-budget/nutrition/`

Then add it to your home screen:

- **iPhone (Safari)**: Share → Add to Home Screen.
- **Android (Chrome)**: menu ⋮ → Add to Home screen (or Install app).

Installing matters: it keeps the camera and storage more reliable, and on iPhone, Safari can clear data from websites you haven't opened in a while, which doesn't apply to home-screen apps.

## Turn on AI food entry (optional)

AI features use your own Claude API key. It's billed per use by Anthropic and is separate from a Claude.ai subscription.

1. Go to [platform.claude.com](https://platform.claude.com), sign in, add a payment method or credit.
2. Recommended: create a separate **workspace** for this app and give it a **monthly spend limit** (for example $5). If the key ever leaked, that caps the damage.
3. Create an API key in that workspace.
4. In the app: Settings → AI food entry → paste the key → **Test key**.

Rough cost per photo at December 2026 list prices: Opus 5.5 about 4–8¢, Sonnet 5.5 about 2–4¢, Haiku 5.5 well under 1¢. Text descriptions cost less. These are estimates; your Console's usage page shows real spend.

Things to know:

- The key is stored only in this browser on this phone and is sent only to Anthropic. It is not included in exported backups.
- Anyone who can unlock your phone and open the app could read the key in Settings. The spend limit is your safety net.
- The app turns on Anthropic's server-side fallback: if the chosen model declines a request, Anthropic may retry it on another model, which can be priced differently.
- AI estimates from photos are approximate. Published studies of general-purpose AI models found single-meal calorie errors averaging around a third, mostly from portion size. Use the review screen to correct portions, and weigh food when it matters.

## USDA key (optional)

USDA search works out of the box with a shared demo key limited to about 30 searches an hour and 50 a day (per network). A free personal key from [api.data.gov/signup](https://api.data.gov/signup/) raises that to 1,000 an hour. Paste it in Settings → USDA food search.

## Privacy

- Your diary, foods, water, weights and settings live in this browser's storage on your device. Nothing is uploaded to any server run for this app.
- Searches go to USDA and Open Food Facts. Barcode lookups send the barcode number. AI entries send the photo or text to Anthropic.
- There's no sync between devices. Use Export backup / Import backup to move or protect your data, and export now and then.

## Data sources

- [Open Food Facts](https://world.openfoodfacts.org): open, crowd-sourced product database ([Open Database License](https://opendatacommons.org/licenses/odbl/1-0/)). Quality varies by product; check labels for anything important.
- [USDA FoodData Central](https://fdc.nal.usda.gov): public domain.

Numbers in this app are estimates for general wellness tracking, not medical advice.

## For developers

Plain HTML, CSS and JavaScript modules. No build step for the app itself.

```
nutrition/
  index.html, manifest.webmanifest, sw.js   app shell, install manifest, offline cache
  css/app.css                                all styles (light and dark)
  js/app.js                                  tabs, rendering, service worker registration
  js/state.js, js/db.js                      data model and IndexedDB storage
  js/foodapi.js                              Open Food Facts + USDA
  js/ai.js                                   Claude API (structured output)
  js/scanner.js                              barcode scanning
  js/goals.js, js/nutrients.js, js/dates.js  calculations and units
  js/charts.js                               SVG charts
  js/views/*.js                              screens
  vendor/                                    bundled libraries (generated, do not edit)
  tools/                                     script that builds vendor/
  tests/                                     browser tests with mocked APIs
```

Run locally:

```
cd nutrition
python3 -m http.server 8765
# open http://localhost:8765/
```

Rebuild the bundled libraries (Anthropic SDK, zod, barcode decoder):

```
cd nutrition/tools
npm ci
npm run build
```

After changing anything in `vendor/`, bump `CACHE` in `sw.js` (e.g. `rio-nutrition-v2`) so installed copies pick up the new files.

Run the tests (needs Playwright with Chromium; all network calls are mocked):

```
cd nutrition
python3 -m http.server 8765 --bind 127.0.0.1 &
node tests/e2e-main.cjs
node tests/e2e-extra.cjs
```
