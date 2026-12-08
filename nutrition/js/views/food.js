// Food detail sheet: choose a portion, preview nutrition, add to a meal, or
// edit/delete an existing diary entry.

import { h, icon, openSheet, segmented, toast, spinner, fill } from "../ui.js";
import { MEALS, NUTRIENTS, unitOptions, defaultPortion, nutrientsFor, fmtNutrient, fmt, fmtQty, percentDV } from "../nutrients.js";
import { state, logFood, updateEntry, deleteEntry, restoreEntry, toggleFavorite, getFood, rememberFood } from "../state.js";
import { fdcDetail } from "../foodapi.js";

export const SOURCE_LABEL = {
  off: "Open Food Facts",
  usda: "USDA",
  custom: "My food",
  ai: "AI estimate",
  quick: "Quick add",
};

export function sourceBadge(food) {
  const label = food.origin === "ai-label" ? "Label read by AI" : SOURCE_LABEL[food.source] || food.source;
  return h("span", { class: `badge badge-${food.source}` }, label);
}

export function macroLine(n) {
  return h(
    "span",
    { class: "macro-line" },
    h("span", { class: "m m-p" }, `P ${fmtNutrient("protein", n.protein ?? 0)}g`),
    h("span", { class: "m m-c" }, `C ${fmtNutrient("carbs", n.carbs ?? 0)}g`),
    h("span", { class: "m m-f" }, `F ${fmtNutrient("fat", n.fat ?? 0)}g`),
  );
}

export function nutrientTable(n, { goals } = {}) {
  const rows = NUTRIENTS.filter((x) => x.key !== "kcal").map((x) => {
    const v = n[x.key];
    const pct = percentDV(x.key, v);
    const goal = goals?.[x.key];
    return h(
      "tr",
      { class: v == null ? "na" : "" },
      h("th", { scope: "row" }, x.label),
      h("td", {}, v == null ? "–" : `${fmtNutrient(x.key, v)} ${x.unit}`),
      h("td", { class: "pct" }, goal ? `${Math.round(((v || 0) / goal) * 100)}% goal` : pct != null ? `${Math.round(pct)}% DV` : ""),
    );
  });
  return h("table", { class: "nutrient-table" }, h("tbody", {}, rows));
}

/**
 * @param {object} opts
 * @param {object} opts.food
 * @param {string} [opts.meal]
 * @param {string} [opts.date]
 * @param {object} [opts.entry]  existing diary entry to edit
 * @param {Function} [opts.onDone]
 */
export function openFoodSheet({ food, meal, date, entry, onDone }) {
  let current = { ...food };
  let mealKey = entry?.meal || meal || "snacks";
  let qty;
  let unit;
  let options = unitOptions(current);

  if (entry) {
    unit = options.find((o) => o.label === entry.unitLabel) || { label: entry.unitLabel, amount: entry.unitAmount };
    if (!options.find((o) => o.label === unit.label)) options = [unit, ...options];
    qty = entry.qty;
  } else {
    const d = defaultPortion(current);
    qty = d.qty;
    unit = d.unit;
  }

  const qtyInput = h("input", { type: "number", inputmode: "decimal", step: "any", min: "0", class: "qty-input", "aria-label": "Amount", value: fmtQty(qty) });
  const unitSelect = h("select", { class: "unit-select", "aria-label": "Unit" });
  const preview = h("div", { class: "food-preview" });
  const details = h("details", { class: "more" }, h("summary", {}, "All nutrients"), h("div", {}));
  const favBtn = h("button", { class: "icon-btn fav", "aria-label": "Favorite", "aria-pressed": "false" }, icon("star"));

  function fillUnits() {
    unitSelect.replaceChildren(...options.map((o, i) => h("option", { value: String(i) }, o.label)));
    const idx = Math.max(0, options.findIndex((o) => o.label === unit.label));
    unitSelect.value = String(idx);
    unit = options[idx];
  }

  function update() {
    const q = parseFloat(qtyInput.value);
    qty = Number.isFinite(q) && q >= 0 ? q : 0;
    const n = nutrientsFor(current, qty * unit.amount);
    const grams = current.baseUnit === "g" || current.baseUnit === "ml" ? `${fmt(qty * unit.amount)} ${current.baseUnit}` : "";
    fill(preview,
      h("div", { class: "preview-kcal" }, h("strong", {}, fmtNutrient("kcal", n.kcal ?? 0)), h("span", {}, " kcal")),
      macroLine(n),
      grams && !["g", "ml"].includes(unit.label) ? h("div", { class: "muted small" }, `= ${grams}`) : null,
    );
    details.lastChild.replaceChildren(nutrientTable(n));
    return n;
  }

  fillUnits();
  qtyInput.addEventListener("input", update);
  unitSelect.addEventListener("change", () => {
    const prev = unit;
    unit = options[Number(unitSelect.value)];
    // Keep the same amount when switching between g/oz-style units.
    if (["g", "oz", "ml", "fl oz"].includes(prev.label) && ["g", "oz", "ml", "fl oz"].includes(unit.label)) {
      qtyInput.value = fmtQty((qty * prev.amount) / unit.amount);
    } else if (["g", "ml"].includes(unit.label)) {
      qtyInput.value = fmtQty(qty * prev.amount);
    } else if (!["g", "oz", "ml", "fl oz"].includes(unit.label) && ["g", "oz", "ml", "fl oz"].includes(prev.label)) {
      qtyInput.value = "1";
    }
    update();
  });

  const step = (d) => {
    const v = Math.max(0, (parseFloat(qtyInput.value) || 0) + d);
    qtyInput.value = fmtQty(v);
    update();
  };
  const isMass = () => ["g", "ml"].includes(unit.label);
  const minus = h("button", { class: "icon-btn step", "aria-label": "Less", onclick: () => step(isMass() ? -10 : -0.5) }, icon("minus"));
  const plus = h("button", { class: "icon-btn step", "aria-label": "More", onclick: () => step(isMass() ? 10 : 0.5) }, icon("plus"));

  const mealPicker = segmented(
    MEALS.map((m) => ({ value: m.key, label: m.label })),
    mealKey,
    (v) => {
      mealKey = v;
      if (!entry) addBtn.textContent = `Add to ${MEALS.find((m) => m.key === v).label}`;
    },
    { name: "meal" },
  );

  const note =
    current.source === "off"
      ? "Crowd-sourced data from Open Food Facts. Worth a glance against the package label."
      : current.source === "ai"
        ? `Estimated by Claude${current.aiConfidence ? ` (${current.aiConfidence} confidence)` : ""}. Adjust the amount if the portion looks off.`
        : current.origin === "ai-label"
          ? "Read from the nutrition label by Claude. Check the numbers once; it's saved to your foods."
          : null;

  const head = h(
    "div",
    { class: "food-head" },
    h("div", {}, h("div", { class: "food-brand" }, current.brand || ""), h("div", { class: "food-badges" }, sourceBadge(current))),
    favBtn,
  );

  const body = h(
    "div",
    { class: "food-sheet" },
    head,
    h("div", { class: "portion-row" }, minus, qtyInput, plus, unitSelect),
    preview,
    h("div", { class: "field-label" }, "Meal"),
    mealPicker,
    details,
    note ? h("p", { class: "note" }, icon("info"), note) : null,
  );

  const sheet = openSheet({ title: current.name, content: body, onClose: (result) => onDone?.(result) });

  const addBtn = h(
    "button",
    {
      class: "btn btn-primary grow",
      onclick: async () => {
        if (!(qty > 0)) return toast("Enter an amount above zero.");
        addBtn.disabled = true;
        if (entry) {
          await updateEntry(entry, { qty, unit, meal: mealKey });
          toast("Entry updated");
        } else {
          const e = await logFood({ food: current, qty, unit, meal: mealKey, date: date || state.date });
          toast(`Added ${current.name}`, { action: () => deleteEntry(e), actionText: "Undo" });
        }
        sheet.close("saved");
      },
    },
    entry ? "Save" : `Add to ${MEALS.find((m) => m.key === mealKey).label}`,
  );
  const delBtn = entry
    ? h(
        "button",
        {
          class: "btn btn-ghost danger-text",
          onclick: async () => {
            await deleteEntry(entry);
            toast("Entry deleted", { action: () => restoreEntry(entry), actionText: "Undo" });
            sheet.close("deleted");
          },
        },
        icon("trash"),
        "Delete",
      )
    : null;
  sheet.setActions(delBtn, addBtn);

  // Favorite state.
  getFood(current.id).then((f) => {
    favBtn.setAttribute("aria-pressed", String(!!f?.favorite));
    favBtn.classList.toggle("on", !!f?.favorite);
  });
  favBtn.addEventListener("click", async () => {
    const on = await toggleFavorite(current);
    favBtn.setAttribute("aria-pressed", String(on));
    favBtn.classList.toggle("on", on);
    toast(on ? "Added to favorites" : "Removed from favorites");
  });

  update();

  // USDA search results lack household portions (cups, slices); fetch them.
  if (current.source === "usda" && current.fdcId && !entry && !(current.servings || []).length) {
    const loading = spinner("Loading portions…");
    preview.after(loading);
    fdcDetail(current.fdcId, state.settings.usdaKey)
      .then(async (full) => {
        loading.remove();
        if (!full || !full.servings.length) return;
        current = { ...current, servings: full.servings, nutrients: Object.keys(full.nutrients).length ? full.nutrients : current.nutrients };
        options = unitOptions(current);
        const d = defaultPortion(current);
        unit = d.unit;
        qtyInput.value = fmtQty(d.qty);
        fillUnits();
        update();
        await rememberFood(current);
      })
      .catch(() => loading.remove());
  }

  return sheet;
}
