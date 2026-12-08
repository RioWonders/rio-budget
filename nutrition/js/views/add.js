// "Add food" flow: search (your foods, USDA, Open Food Facts), barcode scan,
// AI photo / label / text entry, quick add and custom foods.

import { h, icon, openSheet, toast, spinner, emptyState, field, numberInput, segmented, debounce, fill } from "../ui.js";
import { MEALS, MICROS, fmtNutrient, barcodeVariants, cleanNutrients, nutrientsFor, sumNutrients } from "../nutrients.js";
import { state, recentFoods, libraryFoods, frequentForMeal, foodByBarcode, quickAdd, saveCustomFood, logFood, deleteEntry, rememberFood } from "../state.js";
import { offSearch, fdcSearch, lookupBarcode } from "../foodapi.js";
import { analyzeFood, prepareImage, itemToFood, labelToFood, AiError } from "../ai.js";
import { startScanner, decodeImageFile, cameraSupported } from "../scanner.js";
import { openFoodSheet, macroLine } from "./food.js";
import { uid } from "../db.js";
import { mealForNow } from "../dates.js";

function foodRow(food, onPick, { sub } = {}) {
  const n = food.nutrients || {};
  const per =
    food.baseUnit === "serving" ? (food.servings?.[0]?.label || "serving") : `per ${food.baseAmount || 100} ${food.baseUnit}`;
  return h(
    "button",
    { class: "food-row", onclick: () => onPick(food) },
    h(
      "div",
      { class: "food-row-main" },
      h("div", { class: "food-row-name" }, food.name),
      h("div", { class: "food-row-sub" }, sub || [food.brand, per].filter(Boolean).join(" · ")),
    ),
    h("div", { class: "food-row-kcal" }, n.kcal != null ? fmtNutrient("kcal", n.kcal) : "–", h("span", {}, " kcal")),
  );
}

function matches(food, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${food.name} ${food.brand || ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function openAddSheet({ meal, date } = {}) {
  let mealKey = meal || mealForNow();
  const day = date || state.date;
  let searchCtrl = null;

  const input = h("input", { type: "search", placeholder: "Search foods (e.g. banana, Cheerios)", enterkeyhint: "search", autocomplete: "off", "aria-label": "Search foods" });
  const form = h(
    "form",
    {
      class: "search-form",
      onsubmit: (e) => {
        e.preventDefault();
        input.blur();
        remoteSearch(input.value.trim());
      },
    },
    icon("search"),
    input,
    h("button", { class: "btn btn-primary btn-sm", type: "submit" }, "Search"),
  );

  const results = h("div", { class: "results" });
  // After logging, go back to the diary so the new entry is visible.
  const pick = (food) => openFoodSheet({ food, meal: mealKey, date: day, onDone: (r) => r === "saved" && sheet.close() });
  // Each tool replaces this sheet; closing it returns to the diary.
  const go = (fn) => () => (sheet.close(), fn({ meal: mealKey, date: day }));

  const actions = h(
    "div",
    { class: "add-actions" },
    actionTile("barcode", "Scan barcode", go(openScanner)),
    actionTile("camera", "Snap a meal", go((o) => openAiSheet({ mode: "meal", ...o })), "AI"),
    actionTile("text", "Describe it", go((o) => openAiSheet({ mode: "text", ...o })), "AI"),
    actionTile("bolt", "Quick add", go(openQuickAdd)),
    actionTile("edit", "Create food", go(openCreateFood)),
  );

  const mealPicker = segmented(MEALS.map((m) => ({ value: m.key, label: m.label })), mealKey, (v) => {
    mealKey = v;
    showDefault();
  });

  const sheet = openSheet({
    title: "Add food",
    full: true,
    content: [mealPicker, form, actions, results],
    onClose: () => searchCtrl?.abort(),
  });

  async function showDefault() {
    const [freq, recent, lib] = await Promise.all([frequentForMeal(mealKey, day), recentFoods(25), libraryFoods()]);
    const favs = lib.filter((f) => f.favorite);
    const sections = [];
    if (favs.length) sections.push(section("Favorites", favs.map((f) => foodRow(f, pick))));
    if (freq.length) {
      const libById = new Map(lib.map((f) => [f.id, f]));
      sections.push(
        section(
          `Often at ${MEALS.find((m) => m.key === mealKey).label.toLowerCase()}`,
          freq.map((e) => foodRow(libById.get(e.foodId) || e.food, pick, { sub: `${e.qty} × ${e.unitLabel}` })),
        ),
      );
    }
    if (recent.length) sections.push(section("Recent", recent.map((f) => foodRow(f, pick))));
    if (!sections.length) {
      sections.push(
        emptyState(
          "Search above, scan a barcode, or let Claude estimate a meal from a photo. Foods you log show up here for one-tap re-logging.",
        ),
      );
    }
    results.replaceChildren(...sections);
  }

  const localFilter = debounce(async () => {
    const q = input.value.trim();
    if (!q) return showDefault();
    const lib = await libraryFoods();
    const mine = lib.filter((f) => matches(f, q)).sort((a, b) => (b.useCount || 0) - (a.useCount || 0)).slice(0, 20);
    fill(results,
      mine.length ? section("Your foods", mine.map((f) => foodRow(f, pick))) : null,
      h("p", { class: "muted small center" }, "Press Search to look up USDA and Open Food Facts."),
    );
  }, 150);
  input.addEventListener("input", localFilter);

  async function remoteSearch(q) {
    if (!q) return;
    searchCtrl?.abort();
    searchCtrl = new AbortController();
    const signal = searchCtrl.signal;
    const lib = await libraryFoods();
    const mine = lib.filter((f) => matches(f, q)).slice(0, 10);
    const usdaBox = h("div", {}, spinner("Searching USDA…"));
    const offBox = h("div", {}, spinner("Searching Open Food Facts…"));
    fill(results,
      mine.length ? section("Your foods", mine.map((f) => foodRow(f, pick))) : null,
      section("Generic foods · USDA", usdaBox),
      section("Brands & packaged · Open Food Facts", offBox),
    );
    const fillBox = (box, promise, emptyText) =>
      promise
        .then((list) => {
          if (signal.aborted) return;
          box.replaceChildren(...(list.length ? list.map((f) => foodRow(f, pick)) : [h("p", { class: "muted small" }, emptyText)]));
        })
        .catch((e) => {
          if (signal.aborted) return;
          box.replaceChildren(h("p", { class: "error small" }, e.message));
        });
    fillBox(usdaBox, fdcSearch(q, state.settings.usdaKey, { signal }), "No generic matches.");
    fillBox(offBox, offSearch(q, { signal }), "No packaged products found.");
  }

  showDefault();
  return sheet;
}

function section(title, ...children) {
  return h("section", { class: "result-section" }, h("h3", {}, title), ...children);
}

function actionTile(iconName, label, onclick, tag) {
  return h("button", { class: "action-tile", onclick }, icon(iconName), h("span", {}, label), tag ? h("em", { class: "tag" }, tag) : null);
}

// ---------------- Barcode scanner ----------------

export function openScanner({ meal, date }) {
  let ctrl = null;
  const video = h("video", { class: "scan-video", playsinline: true, muted: true, autoplay: true });
  const status = h("p", { class: "scan-status" }, "Point the camera at a barcode");
  const torchBtn = h("button", { class: "btn btn-ghost btn-sm", hidden: true }, icon("flash"), "Light");
  const photoInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const codeInput = h("input", { type: "text", inputmode: "numeric", pattern: "[0-9]*", placeholder: "Type the barcode number", "aria-label": "Barcode number" });

  const viewport = h("div", { class: "scan-viewport" }, video, h("div", { class: "scan-reticle" }));
  const manual = h(
    "form",
    {
      class: "scan-manual",
      onsubmit: (e) => {
        e.preventDefault();
        const code = codeInput.value.replace(/\D/g, "");
        if (code.length >= 8) found(code);
        else toast("Barcodes are 8 to 14 digits.");
      },
    },
    codeInput,
    h("button", { class: "btn btn-ghost btn-sm", type: "submit" }, "Look up"),
  );
  const tools = h(
    "div",
    { class: "scan-tools" },
    torchBtn,
    h("button", { class: "btn btn-ghost btn-sm", onclick: () => photoInput.click() }, icon("image"), "Use a photo"),
  );
  const result = h("div", { class: "scan-result" });

  const sheet = openSheet({
    title: "Scan barcode",
    full: true,
    className: "scan-sheet",
    content: [viewport, status, tools, manual, result, photoInput],
    onClose: () => ctrl?.stop(),
  });

  photoInput.addEventListener("change", async () => {
    const file = photoInput.files?.[0];
    photoInput.value = "";
    if (!file) return;
    status.textContent = "Reading barcode from photo…";
    try {
      const code = await decodeImageFile(file);
      if (code) found(code);
      else status.textContent = "No barcode found in that photo. Try closer, with the barcode flat and in focus.";
    } catch {
      status.textContent = "Couldn't read that photo.";
    }
  });

  torchBtn.addEventListener("click", async () => {
    const on = await ctrl?.toggleTorch();
    torchBtn.classList.toggle("on", !!on);
  });

  async function start() {
    result.replaceChildren();
    viewport.hidden = false;
    if (!cameraSupported()) {
      viewport.hidden = true;
      status.textContent = "Live camera isn't available here. Use a photo or type the number.";
      return;
    }
    status.textContent = "Starting camera…";
    try {
      ctrl = await startScanner(video, found);
      torchBtn.hidden = !ctrl.torchAvailable;
      status.textContent = "Point the camera at a barcode";
    } catch (e) {
      viewport.hidden = true;
      status.textContent =
        e?.name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access for this site, or use a photo / type the number below."
          : "Couldn't start the camera. Use a photo or type the number below.";
    }
  }

  async function found(code) {
    ctrl?.stop();
    viewport.hidden = true;
    torchBtn.hidden = true;
    status.textContent = `Barcode ${code}`;
    result.replaceChildren(spinner("Looking it up…"));
    try {
      const local = await foodByBarcode(code, barcodeVariants(code));
      const food = local || (await lookupBarcode(code, state.settings.usdaKey));
      if (food) {
        if (!local) await rememberFood(food);
        sheet.close();
        openFoodSheet({ food, meal, date });
        return;
      }
      notFound(code);
    } catch (e) {
      result.replaceChildren(
        h("p", { class: "error" }, e.message),
        h("button", { class: "btn btn-primary", onclick: () => found(code) }, "Try again"),
        notFoundOptions(code),
      );
    }
  }

  function notFound(code) {
    result.replaceChildren(
      h("div", { class: "card notice" }, h("strong", {}, "Not in the food databases yet"), h("p", { class: "muted" }, "Snap the Nutrition Facts panel and Claude will read it. It's saved to your foods, so this barcode works instantly next time.")),
      notFoundOptions(code),
    );
  }

  function notFoundOptions(code) {
    return h(
      "div",
      { class: "stack" },
      h("button", { class: "btn btn-primary", onclick: () => (sheet.close(), openAiSheet({ mode: "label", meal, date, barcode: code })) }, icon("sparkle"), "Read the label with AI"),
      h("button", { class: "btn btn-ghost", onclick: () => (sheet.close(), openCreateFood({ meal, date, barcode: code })) }, icon("edit"), "Enter it manually"),
      h("button", { class: "btn btn-ghost", onclick: () => start() }, icon("barcode"), "Scan another"),
    );
  }

  start();
  return sheet;
}

// ---------------- AI entry ----------------

const AI_TITLES = { meal: "Snap a meal", label: "Read a nutrition label", text: "Describe what you ate" };

export function openAiSheet({ mode, meal, date, barcode }) {
  let mealKey = meal || mealForNow();
  let image = null;
  let ctrl = null;
  const sheet = openSheet({ title: AI_TITLES[mode], full: true, onClose: () => ctrl?.abort() });

  if (!state.settings.aiKey) {
    sheet.setContent(
      h("div", { class: "stack" }, h("p", {}, "AI food entry uses Claude with your own Claude API key, which stays on this device."), h("p", { class: "muted" }, "Add a key in Settings → AI, then come back here.")),
    );
    sheet.setActions(h("button", { class: "btn btn-primary grow", onclick: () => (sheet.close(), (location.hash = "#settings")) }, "Open Settings"));
    return sheet;
  }

  const takeInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const pickInput = h("input", { type: "file", accept: "image/*", hidden: true });
  const preview = h("div", { class: "ai-preview" });
  const textArea = h("textarea", {
    rows: mode === "text" ? 5 : 2,
    placeholder:
      mode === "text"
        ? "e.g. 2 scrambled eggs with butter, a slice of sourdough toast, and a latte with oat milk"
        : mode === "label"
          ? "Optional: anything to add (e.g. I ate half the package)"
          : "Optional: details Claude can't see (e.g. cooked in 1 tbsp olive oil, about 1.5 cups of rice)",
    "aria-label": mode === "text" ? "What you ate" : "Extra details",
  });
  const analyzeBtn = h("button", { class: "btn btn-primary grow", onclick: () => run() }, icon("sparkle"), mode === "label" ? "Read label" : "Estimate nutrition");

  for (const inp of [takeInput, pickInput]) {
    inp.addEventListener("change", async () => {
      const file = inp.files?.[0];
      inp.value = "";
      if (!file) return;
      preview.replaceChildren(spinner("Preparing photo…"));
      try {
        image = await prepareImage(file);
        preview.replaceChildren(h("img", { src: image.previewUrl, alt: "Selected photo" }));
      } catch {
        image = null;
        preview.replaceChildren(h("p", { class: "error" }, "Couldn't open that image."));
      }
    });
  }

  const intro = {
    meal: "Take a photo of your plate. Claude identifies each food, estimates the portion, and you review before anything is logged.",
    label: barcode
      ? `Barcode ${barcode} wasn't found. Photograph the Nutrition Facts panel; Claude reads it and saves it as your food for next time.`
      : "Photograph the Nutrition Facts panel. Claude reads the values and saves the product to your foods.",
    text: "Type it the way you'd say it. Claude splits it into items with portions and estimates each one.",
  }[mode];

  const photoButtons =
    mode === "text"
      ? null
      : h(
          "div",
          { class: "row gap" },
          h("button", { class: "btn btn-ghost grow", onclick: () => takeInput.click() }, icon("camera"), "Take photo"),
          h("button", { class: "btn btn-ghost grow", onclick: () => pickInput.click() }, icon("image"), "Choose photo"),
        );

  function showForm() {
    sheet.setContent(h("p", { class: "muted" }, intro), photoButtons, preview, textArea, takeInput, pickInput);
    sheet.setActions(analyzeBtn);
  }

  async function run() {
    const text = textArea.value.trim();
    if (mode === "text" && !text) return toast("Describe what you ate first.");
    if (mode !== "text" && !image) return toast("Add a photo first.");
    ctrl = new AbortController();
    const msg = mode === "label" ? "Claude is reading the label…" : "Claude is estimating your meal…";
    sheet.setContent(image ? h("div", { class: "ai-preview" }, h("img", { src: image.previewUrl, alt: "" })) : null, spinner(msg));
    sheet.setActions(h("button", { class: "btn btn-ghost grow", onclick: () => (ctrl.abort(), showForm()) }, "Cancel"));
    try {
      const { result } = await analyzeFood({ mode, apiKey: state.settings.aiKey, model: state.settings.aiModel, image, text, signal: ctrl.signal });
      if (mode === "label") await showLabel(result);
      else showItems(result);
    } catch (e) {
      if (e instanceof AiError && e.kind === "cancelled") return;
      showForm();
      preview.after(h("p", { class: "error" }, e.message));
    }
  }

  async function showLabel(label) {
    const food = labelToFood(label, { barcode, uidFn: uid });
    if (!Object.keys(food.nutrients).length) {
      showForm();
      preview.after(h("p", { class: "error" }, "Couldn't read any nutrition values. Try a sharper, closer photo of the panel."));
      return;
    }
    const saved = await saveCustomFood(food);
    sheet.close();
    if (!label.legible) toast("The panel wasn't fully legible, so some values are estimates. Check them.", { ms: 6000 });
    else if (label.notes) toast(label.notes, { ms: 6000 });
    openFoodSheet({ food: saved, meal: mealKey, date });
  }

  function showItems(result) {
    const rows = result.items.map((item) => ({ item, food: itemToFood(item, uid), mult: 1, on: true }));
    if (!rows.length) {
      showForm();
      preview.after(h("p", { class: "error" }, "Claude didn't find any food to log. Try another photo or describe it in words."));
      return;
    }
    const totalEl = h("div", { class: "ai-total" });
    const addBtn = h("button", { class: "btn btn-primary grow" });
    const mults = [0.5, 0.75, 1, 1.25, 1.5, 2];

    const renderTotal = () => {
      const chosen = rows.filter((r) => r.on);
      const sum = sumNutrients(chosen.map((r) => nutrientsFor(r.food, r.food.baseAmount * r.mult)));
      totalEl.replaceChildren(h("strong", {}, `${fmtNutrient("kcal", sum.kcal || 0)} kcal`), macroLine(sum));
      addBtn.textContent = chosen.length ? `Add ${chosen.length} item${chosen.length > 1 ? "s" : ""} to ${MEALS.find((m) => m.key === mealKey).label}` : "Select items to add";
      addBtn.disabled = !chosen.length;
    };

    const list = rows.map((r) => {
      const check = h("input", { type: "checkbox", checked: true, "aria-label": `Include ${r.item.name}` });
      const kcalEl = h("span", { class: "food-row-kcal" });
      const macroEl = h("div", {});
      const sel = h("select", { "aria-label": `Portion multiplier for ${r.item.name}` }, mults.map((m) => h("option", { value: String(m) }, `× ${m}`)));
      sel.value = "1";
      const upd = () => {
        const n = nutrientsFor(r.food, r.food.baseAmount * r.mult);
        kcalEl.textContent = `${fmtNutrient("kcal", n.kcal || 0)} kcal`;
        macroEl.replaceChildren(macroLine(n));
        renderTotal();
      };
      check.addEventListener("change", () => ((r.on = check.checked), renderTotal()));
      sel.addEventListener("change", () => ((r.mult = Number(sel.value)), upd()));
      upd();
      return h(
        "div",
        { class: "ai-item" },
        h("label", { class: "ai-item-check" }, check),
        h(
          "div",
          { class: "ai-item-main" },
          h("div", { class: "food-row-name" }, r.item.name, " ", h("span", { class: `conf conf-${r.item.confidence}` }, r.item.confidence)),
          h("div", { class: "food-row-sub" }, r.item.portion),
          macroEl,
        ),
        h("div", { class: "ai-item-side" }, kcalEl, sel),
      );
    });

    const mealPicker = segmented(MEALS.map((m) => ({ value: m.key, label: m.label })), mealKey, (v) => {
      mealKey = v;
      renderTotal();
    });

    addBtn.addEventListener("click", async () => {
      addBtn.disabled = true;
      const added = [];
      for (const r of rows.filter((x) => x.on)) {
        const unit = { label: r.food.servings[0].label, amount: r.food.baseAmount };
        added.push(await logFood({ food: r.food, qty: r.mult, unit, meal: mealKey, date }));
      }
      sheet.close();
      toast(`Added ${added.length} item${added.length > 1 ? "s" : ""}`, { action: () => added.forEach((e) => deleteEntry(e)), actionText: "Undo" });
    });

    sheet.setTitle("Review Claude's estimate");
    sheet.setContent(
      image ? h("div", { class: "ai-preview small" }, h("img", { src: image.previewUrl, alt: "" })) : null,
      h("div", { class: "ai-list" }, list),
      totalEl,
      result.notes ? h("p", { class: "note" }, icon("info"), result.notes) : null,
      h("div", { class: "field-label" }, "Meal"),
      mealPicker,
      h("p", { class: "muted small" }, "Photo estimates for a single meal can be off by a third or more, mostly from portion size. Adjust with × if a portion looks wrong; weigh food when precision matters."),
    );
    sheet.setActions(h("button", { class: "btn btn-ghost", onclick: () => showForm() }, "Retake"), addBtn);
    renderTotal();
  }

  showForm();
  return sheet;
}

// ---------------- Quick add ----------------

export function openQuickAdd({ meal, date }) {
  let mealKey = meal || mealForNow();
  const name = h("input", { type: "text", placeholder: "e.g. Coffee shop muffin" });
  const kcal = numberInput({ placeholder: "0", required: true });
  const p = numberInput({ placeholder: "0" });
  const c = numberInput({ placeholder: "0" });
  const f = numberInput({ placeholder: "0" });
  const sheet = openSheet({
    title: "Quick add",
    content: [
      field("Name (optional)", name),
      field("Calories", kcal),
      h("div", { class: "grid3" }, field("Protein g", p), field("Carbs g", c), field("Fat g", f)),
      h("div", { class: "field-label" }, "Meal"),
      segmented(MEALS.map((m) => ({ value: m.key, label: m.label })), mealKey, (v) => (mealKey = v)),
    ],
  });
  sheet.setActions(
    h(
      "button",
      {
        class: "btn btn-primary grow",
        onclick: async () => {
          const k = parseFloat(kcal.value);
          if (!(k >= 0)) return toast("Enter calories.");
          const e = await quickAdd({ name: name.value.trim(), kcal: k, protein: p.value, carbs: c.value, fat: f.value, meal: mealKey, date: date || state.date });
          sheet.close();
          toast("Added", { action: () => deleteEntry(e), actionText: "Undo" });
        },
      },
      "Add",
    ),
  );
  setTimeout(() => kcal.focus(), 250);
}

// ---------------- Create / edit a custom food ----------------

export function openCreateFood({ meal, date, barcode, food: existing, onSaved } = {}) {
  const ex = existing || {};
  const perServing = ex.baseUnit === "serving" ? ex.nutrients || {} : nutrientsFor(ex, ex.servings?.[0]?.amount || ex.baseAmount || 0);
  const name = h("input", { type: "text", required: true, value: ex.name || "" });
  const brand = h("input", { type: "text", value: ex.brand || "" });
  const code = h("input", { type: "text", inputmode: "numeric", value: barcode || ex.barcode || "" });
  const servingLabel = h("input", { type: "text", placeholder: "e.g. 1 cup, 1 bar, 2 cookies", value: (ex.servings?.[0]?.label || "1 serving").replace(/^serving \((.*)\)$/, "$1").replace(/\s*\(\s*[\d.,]+\s*(g|ml)\s*\)$/i, "") });
  const servingSize = numberInput({ placeholder: "optional", value: ex.baseUnit !== "serving" && ex.servings?.[0]?.amount ? String(Math.round(ex.servings[0].amount * 10) / 10) : "" });
  let sizeUnit = ex.baseUnit === "ml" ? "ml" : "g";
  const inputs = {};
  const nInput = (key) => (inputs[key] = numberInput({ placeholder: "–", value: perServing[key] != null ? String(Math.round(perServing[key] * 10) / 10) : "" }));

  const sheet = openSheet({
    title: existing ? "Edit food" : "Create food",
    full: true,
    content: [
      field("Name", name),
      field("Brand (optional)", brand),
      field("Barcode (optional)", code, "Saving a barcode makes future scans of this product instant."),
      h("h3", { class: "section-title" }, "Serving"),
      field("Serving description", servingLabel),
      h("div", { class: "row gap align-end" }, field("Serving weight", servingSize), segmented([{ value: "g", label: "g" }, { value: "ml", label: "ml" }], sizeUnit, (v) => (sizeUnit = v))),
      h("h3", { class: "section-title" }, "Nutrition per serving"),
      field("Calories", nInput("kcal")),
      h("div", { class: "grid3" }, field("Protein g", nInput("protein")), field("Carbs g", nInput("carbs")), field("Fat g", nInput("fat"))),
      h(
        "details",
        { class: "more" },
        h("summary", {}, "More nutrients"),
        h("div", { class: "grid2" }, MICROS.map((m) => field(`${m.label} ${m.unit}`, nInput(m.key)))),
      ),
    ],
  });
  sheet.setActions(
    h(
      "button",
      {
        class: "btn btn-primary grow",
        onclick: async () => {
          if (!name.value.trim()) return toast("Give the food a name.");
          const raw = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value === "" ? null : parseFloat(el.value)]));
          const nutrients = cleanNutrients(raw);
          if (nutrients.kcal == null) return toast("Enter calories per serving.");
          const size = parseFloat(servingSize.value);
          const label = servingLabel.value.trim() || "serving";
          const hasSize = size > 0;
          const digits = code.value.replace(/\D/g, "");
          const food = {
            id: ex.id || (digits ? `custom:${digits}` : `custom:${uid()}`),
            source: "custom",
            name: name.value.trim(),
            brand: brand.value.trim(),
            barcode: digits || null,
            baseUnit: hasSize ? sizeUnit : "serving",
            baseAmount: hasSize ? size : 1,
            nutrients,
            servings: [{ label: hasSize ? `${label} (${size} ${sizeUnit})` : label, amount: hasSize ? size : 1 }],
          };
          const saved = await saveCustomFood(food);
          sheet.close();
          toast(existing ? "Food updated" : "Food saved");
          onSaved?.(saved);
          if (!existing) openFoodSheet({ food: saved, meal, date });
        },
      },
      "Save food",
    ),
  );
  return sheet;
}
