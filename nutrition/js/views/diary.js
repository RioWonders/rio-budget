// Diary: the day at a glance (calories, macros, water) and each meal's entries.

import { h, icon, openSheet, toast, confirmDialog, numberInput, field } from "../ui.js";
import { MEALS, fmtNutrient, fmt, fmtQty, sumNutrients } from "../nutrients.js";
import { state, entriesFor, totals, waterFor, addWater, deleteWater, copyMeal, allWeights, setWeight, deleteWeight } from "../state.js";
import { friendlyDay, addDays, todayKey, timeLabel } from "../dates.js";
import { fmtWater, toMl, waterUnit, displayWeight, weightUnit, toKg } from "../goals.js";
import { openAddSheet } from "./add.js";
import { openFoodSheet, nutrientTable, macroLine } from "./food.js";

export async function renderDiary(root) {
  const date = state.date;
  const [entries, water, weights] = await Promise.all([entriesFor(date), waterFor(date), allWeights()]);
  if (date !== state.date) return; // user navigated while loading
  const goals = state.settings.goals;
  const t = totals(entries);
  const waterMl = water.reduce((a, w) => a + w.ml, 0);

  root.replaceChildren(
    dateBar(date),
    summaryCard(t, goals),
    waterCard(date, water, waterMl, goals.waterMl),
    ...MEALS.map((m) => mealCard(m, entries.filter((e) => e.meal === m.key), date)),
    h(
      "div",
      { class: "row gap" },
      h("button", { class: "btn btn-ghost grow", onclick: () => openDayNutrients(date, t) }, icon("chart"), "All nutrients"),
      h("button", { class: "btn btn-ghost grow", onclick: () => openWeightSheet(date, weights) }, icon("scale"), weightLabel(weights, date)),
    ),
  );
}

function weightLabel(weights, date) {
  const w = weights.find((x) => x.date === date);
  const u = state.settings.units;
  return w ? `${displayWeight(w.kg, u).toFixed(1)} ${weightUnit(u)}` : "Log weight";
}

function dateBar(date) {
  const input = h("input", { type: "date", value: date, "aria-label": "Pick a date", class: "date-input" });
  input.addEventListener("change", () => {
    if (input.value) setDate(input.value);
  });
  return h(
    "div",
    { class: "date-bar" },
    h("button", { class: "icon-btn", "aria-label": "Previous day", onclick: () => setDate(addDays(date, -1)) }, icon("back")),
    h("label", { class: "date-label" }, h("span", {}, friendlyDay(date)), input),
    h("button", { class: "icon-btn", "aria-label": "Next day", onclick: () => setDate(addDays(date, 1)) }, icon("next")),
    date !== todayKey() ? h("button", { class: "btn btn-sm btn-ghost today-btn", onclick: () => setDate(todayKey()) }, "Today") : null,
  );
}

function setDate(d) {
  state.date = d;
  window.dispatchEvent(new Event("rio:render"));
}

function ring(eaten, goal) {
  const size = 132;
  const r = 56;
  const c = 2 * Math.PI * r;
  const frac = goal > 0 ? Math.min(1, eaten / goal) : 0;
  const over = eaten > goal;
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "ring");
  svg.setAttribute("aria-hidden", "true");
  const track = document.createElementNS(svgNS, "circle");
  Object.entries({ cx: size / 2, cy: size / 2, r, class: "ring-track" }).forEach(([k, v]) => track.setAttribute(k, v));
  const arc = document.createElementNS(svgNS, "circle");
  Object.entries({
    cx: size / 2,
    cy: size / 2,
    r,
    class: `ring-fill ${over ? "over" : ""}`,
    "stroke-dasharray": `${c * frac} ${c}`,
    transform: `rotate(-90 ${size / 2} ${size / 2})`,
  }).forEach(([k, v]) => arc.setAttribute(k, v));
  svg.append(track);
  if (frac > 0) svg.append(arc); // a zero-length arc would still draw a dot
  return svg;
}

function summaryCard(t, goals) {
  const eaten = t.kcal || 0;
  const left = goals.kcal - eaten;
  const over = left < 0;
  const bar = (key, label, cls) => {
    const v = t[key] || 0;
    const g = goals[key] || 0;
    const pct = g ? Math.min(100, (v / g) * 100) : 0;
    return h(
      "div",
      { class: "macro" },
      h("div", { class: "macro-top" }, h("span", {}, label), h("span", { class: "macro-val" }, `${fmtNutrient(key, v)} / ${fmt(g)} g`)),
      h("div", { class: "meter", role: "progressbar", "aria-label": label, "aria-valuenow": Math.round(v), "aria-valuemax": g }, h("div", { class: `meter-fill ${cls}`, style: { width: `${pct}%` } })),
    );
  };
  return h(
    "section",
    { class: "card summary" },
    h(
      "div",
      { class: "summary-top" },
      h(
        "div",
        { class: "ring-wrap" },
        ring(eaten, goals.kcal),
        h("div", { class: "ring-center" }, h("strong", {}, fmt(Math.abs(Math.round(left)))), h("span", {}, over ? "kcal over" : "kcal left")),
      ),
      h(
        "dl",
        { class: "kcal-math" },
        h("div", {}, h("dt", {}, "Goal"), h("dd", {}, fmt(goals.kcal))),
        h("div", {}, h("dt", {}, "Eaten"), h("dd", {}, fmt(Math.round(eaten)))),
        h("div", { class: over ? "over" : "" }, h("dt", {}, over ? "Over" : "Left"), h("dd", {}, over ? h("span", {}, icon("warn", "inline"), fmt(Math.round(-left))) : fmt(Math.round(left)))),
      ),
    ),
    h("div", { class: "macros" }, bar("protein", "Protein", "fill-protein"), bar("carbs", "Carbs", "fill-carbs"), bar("fat", "Fat", "fill-fat"), bar("fiber", "Fiber", "fill-fiber")),
  );
}

function waterCard(date, water, ml, goalMl) {
  const u = state.settings.units;
  const pct = goalMl ? Math.min(100, (ml / goalMl) * 100) : 0;
  const buttons = u === "us" ? [{ ml: 236.6, label: "+8 oz" }, { ml: 500, label: "+16.9 oz" }] : [{ ml: 250, label: "+250 ml" }, { ml: 500, label: "+500 ml" }];
  const add = async (amt) => {
    const rec = await addWater(date, amt);
    toast(`Added ${fmtWater(amt, u)} water`, { action: () => deleteWater(rec.id), actionText: "Undo" });
  };
  const last = water[water.length - 1];
  return h(
    "section",
    { class: "card water" },
    h(
      "div",
      { class: "card-head" },
      h("h2", {}, icon("drop", "water-icon"), "Water"),
      h("span", { class: "water-amt" }, h("strong", {}, fmtWater(ml, u)), ` / ${fmtWater(goalMl, u)}`),
    ),
    h("div", { class: "meter water-meter", role: "progressbar", "aria-label": "Water", "aria-valuenow": Math.round(ml), "aria-valuemax": goalMl }, h("div", { class: "meter-fill fill-water", style: { width: `${pct}%` } })),
    h(
      "div",
      { class: "water-btns" },
      buttons.map((b) => h("button", { class: "btn btn-water", onclick: () => add(b.ml) }, b.label)),
      h("button", { class: "btn btn-ghost", onclick: () => customWater(date) }, "Custom"),
    ),
    last
      ? h(
          "div",
          { class: "water-log" },
          h("span", { class: "muted small" }, `${water.length} drink${water.length > 1 ? "s" : ""} · last ${timeLabel(last.createdAt)}`),
          h("button", { class: "link-btn", onclick: () => waterHistory(date, water) }, "Edit"),
        )
      : null,
  );
}

function customWater(date) {
  const u = state.settings.units;
  const input = numberInput({ placeholder: u === "us" ? "12" : "330" });
  const sheet = openSheet({ title: "Add water", content: [field(`Amount (${waterUnit(u)})`, input)] });
  sheet.setActions(
    h(
      "button",
      {
        class: "btn btn-primary grow",
        onclick: async () => {
          const v = parseFloat(input.value);
          if (!(v > 0)) return toast("Enter an amount.");
          await addWater(date, toMl(v, u));
          sheet.close();
        },
      },
      "Add",
    ),
  );
  setTimeout(() => input.focus(), 250);
}

function waterHistory(date, water) {
  const u = state.settings.units;
  const sheet = openSheet({ title: "Today's water" });
  const render = (list) =>
    sheet.setContent(
      list.length
        ? h(
            "ul",
            { class: "plain-list" },
            list.map((w) =>
              h(
                "li",
                {},
                h("span", {}, `${fmtWater(w.ml, u)} · ${timeLabel(w.createdAt)}`),
                h(
                  "button",
                  {
                    class: "icon-btn",
                    "aria-label": "Delete",
                    onclick: async () => {
                      await deleteWater(w.id);
                      render(list.filter((x) => x.id !== w.id));
                    },
                  },
                  icon("trash"),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "No water logged."),
    );
  render(water);
}

function mealCard(meal, entries, date) {
  const t = sumNutrients(entries.map((e) => e.nutrients));
  const copyBtn = h(
    "button",
    {
      class: "link-btn",
      onclick: async () => {
        const n = await copyMeal(addDays(date, -1), date, meal.key);
        toast(n ? `Copied ${n} item${n > 1 ? "s" : ""} from yesterday` : `Nothing logged at ${meal.label.toLowerCase()} yesterday`);
      },
    },
    icon("copy", "inline"),
    "Copy yesterday",
  );
  return h(
    "section",
    { class: "card meal" },
    h(
      "div",
      { class: "card-head" },
      h("h2", {}, meal.label),
      h("span", { class: "meal-kcal" }, entries.length ? `${fmtNutrient("kcal", t.kcal || 0)} kcal` : ""),
    ),
    entries.length
      ? h(
          "ul",
          { class: "entries" },
          entries.map((e) =>
            h(
              "li",
              {},
              h(
                "button",
                { class: "entry", onclick: () => openFoodSheet({ food: e.food, entry: e }) },
                h(
                  "div",
                  { class: "entry-main" },
                  h("div", { class: "entry-name" }, e.name),
                  h("div", { class: "entry-sub" }, [e.brand, `${fmtQty(e.qty)} × ${e.unitLabel}`].filter(Boolean).join(" · ")),
                ),
                h("div", { class: "entry-kcal" }, fmtNutrient("kcal", e.nutrients.kcal || 0)),
              ),
            ),
          ),
        )
      : null,
    entries.length ? h("div", { class: "meal-macros" }, macroLine(t)) : null,
    h(
      "div",
      { class: "meal-actions" },
      h("button", { class: "btn btn-add", onclick: () => openAddSheet({ meal: meal.key, date }) }, icon("plus"), "Add food"),
      entries.length ? null : copyBtn,
    ),
  );
}

function openDayNutrients(date, t) {
  const goals = state.settings.goals;
  openSheet({
    title: `Nutrients · ${friendlyDay(date)}`,
    content: [
      h("div", { class: "preview-kcal" }, h("strong", {}, fmtNutrient("kcal", t.kcal || 0)), h("span", {}, ` of ${fmt(goals.kcal)} kcal`)),
      nutrientTable(t, { goals: { protein: goals.protein, carbs: goals.carbs, fat: goals.fat, fiber: goals.fiber } }),
      h("p", { class: "muted small" }, "% DV uses the FDA's label Daily Values (2,000 kcal reference). Totals only include nutrients your foods report; packaged-food data often omits vitamins and minerals."),
    ],
  });
}

export function openWeightSheet(date, weights) {
  const u = state.settings.units;
  const existing = weights.find((w) => w.date === date);
  const input = numberInput({ placeholder: u === "us" ? "160.0" : "72.5", value: existing ? displayWeight(existing.kg, u).toFixed(1) : "" });
  const sheet = openSheet({
    title: `Weight · ${friendlyDay(date)}`,
    content: [field(`Weight (${weightUnit(u)})`, input, "Weigh at the same time each day (e.g. after waking) for the cleanest trend.")],
  });
  sheet.setActions(
    existing
      ? h(
          "button",
          {
            class: "btn btn-ghost danger-text",
            onclick: async () => {
              if (await confirmDialog("Delete this weigh-in?", { okText: "Delete", danger: true })) {
                await deleteWeight(date);
                sheet.close();
              }
            },
          },
          "Delete",
        )
      : null,
    h(
      "button",
      {
        class: "btn btn-primary grow",
        onclick: async () => {
          const v = parseFloat(input.value);
          if (!(v > 0)) return toast("Enter your weight.");
          await setWeight(date, toKg(v, u));
          sheet.close();
          toast("Weight saved");
        },
      },
      "Save",
    ),
  );
  setTimeout(() => input.focus(), 250);
}
