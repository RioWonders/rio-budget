// Trends: calories, macros, protein, water, weight and nutrient averages over
// a selectable range. Averages count only days with something logged.

import { h, icon, segmented } from "../ui.js";
import { columnChart, weightChart, segmentedBar, tableView } from "../charts.js";
import { MICROS, fmt, fmtNutrient, sumNutrients } from "../nutrients.js";
import { state, entriesBetween, allWeights } from "../state.js";
import { todayKey, addDays, rangeKeys, shortDate, fromKey, friendlyDay } from "../dates.js";
import { weightTrend, adaptiveTdee, displayWeight, weightUnit, displayWater, waterUnit } from "../goals.js";
import * as db from "../db.js";
import { openWeightSheet } from "./diary.js";

const RANGES = [
  { value: 7, label: "7D" },
  { value: 30, label: "30D" },
  { value: 90, label: "90D" },
  { value: 365, label: "1Y" },
];
let rangeDays = 7;

export async function renderTrends(root) {
  const end = todayKey();
  const start = addDays(end, -(rangeDays - 1));
  const lookback = addDays(end, -Math.max(rangeDays, 60));
  const [entries, water, weights] = await Promise.all([entriesBetween(lookback, end), db.byDateRange("water", start, end), allWeights()]);

  const byDay = new Map();
  for (const e of entries) {
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e.nutrients);
  }
  const dayTotals = new Map([...byDay].map(([d, list]) => [d, sumNutrients(list)]));
  const waterByDay = new Map();
  for (const w of water) waterByDay.set(w.date, (waterByDay.get(w.date) || 0) + w.ml);

  const keys = rangeKeys(start, end);
  const logged = keys.filter((k) => (dayTotals.get(k)?.kcal || 0) > 0);
  const avg = (key) => (logged.length ? logged.reduce((s, k) => s + (dayTotals.get(k)[key] || 0), 0) / logged.length : null);
  const goals = state.settings.goals;
  const u = state.settings.units;

  // Streak of consecutive logged days ending today (or yesterday).
  let streak = 0;
  for (let k = (dayTotals.get(end)?.kcal ? end : addDays(end, -1)); (dayTotals.get(k)?.kcal || 0) > 0; k = addDays(k, -1)) streak++;

  const buckets = bucketize(keys, rangeDays);

  root.replaceChildren(
    h("h1", { class: "page-title" }, "Trends"),
    segmented(RANGES, rangeDays, (v) => {
      rangeDays = v;
      renderTrends(root);
    }),
    h(
      "div",
      { class: "tiles" },
      tile("Avg calories", avg("kcal") != null ? fmt(Math.round(avg("kcal"))) : "–", `goal ${fmt(goals.kcal)}`),
      tile("Avg protein", avg("protein") != null ? `${fmt(Math.round(avg("protein")))} g` : "–", `goal ${fmt(goals.protein)} g`),
      tile("Days logged", `${logged.length}/${keys.length}`),
      tile("Streak", `${streak} day${streak === 1 ? "" : "s"}`),
    ),
    chartCard("Calories", buckets.unit, (host) =>
      columnChart(host, {
        points: buckets.points((ks) => avgOf(ks, dayTotals, "kcal")),
        goal: goals.kcal,
        unit: "kcal",
        color: "var(--viz-kcal)",
      }),
      () => table(buckets, (ks) => avgOf(ks, dayTotals, "kcal"), "kcal"),
    ),
    macroCard(logged, dayTotals),
    chartCard("Protein", buckets.unit, (host) =>
      columnChart(host, {
        points: buckets.points((ks) => avgOf(ks, dayTotals, "protein")),
        goal: goals.protein,
        unit: "g",
        color: "var(--viz-protein)",
      }),
      () => table(buckets, (ks) => avgOf(ks, dayTotals, "protein"), "g"),
    ),
    chartCard("Water", buckets.unit, (host) =>
      columnChart(host, {
        points: buckets.points((ks) => {
          const v = avgMap(ks, waterByDay);
          return v == null ? null : displayWater(v, u);
        }),
        goal: displayWater(goals.waterMl, u),
        unit: waterUnit(u),
        color: "var(--viz-water)",
      }),
      () => table(buckets, (ks) => { const v = avgMap(ks, waterByDay); return v == null ? null : displayWater(v, u); }, waterUnit(u)),
    ),
    weightCard(weights, start, end, dayTotals),
    nutrientCard(logged, dayTotals),
  );
}

function tile(label, value, sub) {
  return h("div", { class: "tile" }, h("div", { class: "tile-label" }, label), h("div", { class: "tile-value" }, value), sub ? h("div", { class: "tile-sub" }, sub) : null);
}

// Daily bars up to a month, weekly averages up to ~4 months, monthly beyond.
function bucketize(keys, days) {
  let groups;
  let unit;
  if (days <= 31) {
    groups = keys.map((k) => ({ keys: [k], label: days <= 7 ? fromKey(k).toLocaleDateString(undefined, { weekday: "narrow" }) : String(fromKey(k).getDate()), tip: friendlyDay(k) }));
    unit = "Daily";
  } else if (days <= 120) {
    groups = [];
    for (let i = keys.length; i > 0; i -= 7) {
      const ks = keys.slice(Math.max(0, i - 7), i);
      groups.unshift({ keys: ks, label: shortDate(ks[0]), tip: `Week of ${shortDate(ks[0])}` });
    }
    unit = "Weekly average";
  } else {
    const byMonth = new Map();
    for (const k of keys) {
      const m = k.slice(0, 7);
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m).push(k);
    }
    groups = [...byMonth.values()].map((ks) => ({
      keys: ks,
      label: fromKey(ks[0]).toLocaleDateString(undefined, { month: "narrow" }),
      tip: fromKey(ks[0]).toLocaleDateString(undefined, { month: "long", year: "numeric" }),
    }));
    unit = "Monthly average";
  }
  return {
    unit,
    groups,
    points: (fn) => groups.map((g) => ({ label: g.label, tipLabel: g.tip, value: fn(g.keys) })),
  };
}

function avgOf(keys, dayTotals, key) {
  const vals = keys.map((k) => dayTotals.get(k)).filter((t) => (t?.kcal || 0) > 0).map((t) => t[key] || 0);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

function avgMap(keys, map) {
  const vals = keys.map((k) => map.get(k)).filter((v) => v > 0);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

function table(buckets, fn, unit) {
  return tableView(
    [buckets.unit === "Daily" ? "Day" : "Period", unit],
    buckets.groups.map((g) => {
      const v = fn(g.keys);
      return [g.tip, v == null ? "–" : fmt(Math.round(v * 10) / 10)];
    }),
  );
}

function chartCard(title, subtitle, draw, makeTable) {
  const host = h("div", { class: "chart-host", dataset: { label: title } });
  let showingTable = false;
  const toggle = h("button", { class: "link-btn", "aria-pressed": "false" }, "Table");
  const card = h("section", { class: "card chart-card" }, h("div", { class: "card-head" }, h("div", {}, h("h2", {}, title), h("div", { class: "muted small" }, subtitle)), toggle), host);
  const render = () => {
    if (showingTable) host.replaceChildren(makeTable());
    else draw(host);
  };
  toggle.addEventListener("click", () => {
    showingTable = !showingTable;
    toggle.textContent = showingTable ? "Chart" : "Table";
    toggle.setAttribute("aria-pressed", String(showingTable));
    render();
  });
  // Draw once the card is in the DOM so the chart can measure its width.
  requestAnimationFrame(render);
  let w = 0;
  new ResizeObserver((es) => {
    const nw = Math.round(es[0].contentRect.width);
    if (w && nw !== w && !showingTable) render();
    w = nw;
  }).observe(host);
  return card;
}

function macroCard(logged, dayTotals) {
  const n = logged.length;
  const avgG = (k) => (n ? logged.reduce((s, d) => s + (dayTotals.get(d)[k] || 0), 0) / n : 0);
  const p = avgG("protein");
  const c = avgG("carbs");
  const f = avgG("fat");
  const host = h("div", { class: "chart-host" });
  const card = h(
    "section",
    { class: "card chart-card" },
    h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Macro split"), h("div", { class: "muted small" }, "Share of calories from protein, carbs and fat"))),
    host,
  );
  requestAnimationFrame(() =>
    segmentedBar(host, [
      { label: "Protein", value: p * 4, color: "var(--viz-protein)", text: `${fmt(Math.round(p))} g` },
      { label: "Carbs", value: c * 4, color: "var(--viz-carbs)", text: `${fmt(Math.round(c))} g` },
      { label: "Fat", value: f * 9, color: "var(--viz-fat)", text: `${fmt(Math.round(f))} g` },
    ]),
  );
  if (!n) host.after(h("p", { class: "muted small" }, "Log some food to see your split."));
  return card;
}

function weightCard(weights, start, end, dayTotals) {
  const u = state.settings.units;
  const host = h("div", { class: "chart-host" });
  const inRange = weights.filter((w) => w.date >= start && w.date <= end);
  const trend = weightTrend(weights, start, end);
  const dailyKcal = Object.fromEntries([...dayTotals].map(([d, t]) => [d, t.kcal || 0]));
  const est = adaptiveTdee({ dailyKcal, weights, endKey: end });
  const logBtn = h("button", { class: "link-btn", onclick: () => openWeightSheet(end, weights) }, "Log today");
  const card = h("section", { class: "card chart-card" }, h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Weight"), h("div", { class: "muted small" }, "Smoothed trend filters out day-to-day water swings")), logBtn), host);

  if (!weights.length) {
    host.replaceChildren(h("p", { class: "muted" }, "No weigh-ins yet. Log your weight a few times a week to see a trend and an estimate of how many calories you actually burn."));
  } else if (!trend.length) {
    host.replaceChildren(h("p", { class: "muted" }, "No weigh-ins in this range."));
  } else {
    const pts = trend.map((t) => ({
      label: shortDate(t.date),
      tipLabel: friendlyDay(t.date),
      trend: displayWeight(t.trend, u),
      kg: t.kg == null ? null : displayWeight(t.kg, u),
    }));
    requestAnimationFrame(() => weightChart(host, { points: pts, unit: weightUnit(u) }));
    const first = trend[0].trend;
    const last = trend[trend.length - 1].trend;
    const delta = displayWeight(last - first, u);
    host.after(
      h(
        "p",
        { class: "muted small" },
        `Trend ${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)} ${weightUnit(u)} over this range · ${inRange.length} weigh-in${inRange.length === 1 ? "" : "s"}`,
      ),
    );
  }

  const estBox = h("div", { class: "estimate" });
  if (est.ok) {
    const perWeek = displayWeight(est.kgPerWeek, u);
    estBox.append(
      h("div", { class: "tile-label" }, "Estimated daily burn (last 4 weeks)"),
      h("div", { class: "tile-value" }, `${fmt(est.tdee)} kcal`),
      h(
        "p",
        { class: "muted small" },
        `You averaged ${fmt(est.avgIntake)} kcal on ${est.loggedDays} logged days while your trend moved ${perWeek >= 0 ? "+" : "−"}${Math.abs(perWeek).toFixed(2)} ${weightUnit(u)}/week. Your goal is ${fmt(state.settings.goals.kcal)} kcal. This estimate assumes your logging is complete; it's often more reliable than formula-based estimates after a few weeks.`,
      ),
    );
  } else {
    estBox.append(
      h("div", { class: "tile-label" }, "Estimated daily burn"),
      h("p", { class: "muted small" }, `Needs 4 weeks with at least 10 logged days and 3 weigh-ins (now: ${est.loggedDays} days, ${est.weighIns} weigh-ins). It then estimates what you really burn from your intake and weight trend.`),
    );
  }
  card.appendChild(estBox);
  return card;
}

function nutrientCard(logged, dayTotals) {
  const n = logged.length;
  const rows = MICROS.filter((m) => m.dv).map((m) => {
    const days = logged.filter((d) => dayTotals.get(d)[m.key] != null);
    const avg = days.length ? days.reduce((s, d) => s + dayTotals.get(d)[m.key], 0) / days.length : null;
    const pct = avg != null ? (avg / m.dv) * 100 : null;
    const over = m.limit && pct != null && pct > 100;
    const width = pct == null ? 0 : Math.min(100, pct);
    return h(
      "div",
      { class: "nut-row" },
      h(
        "div",
        { class: "macro-top" },
        h("span", {}, m.label, m.limit ? h("span", { class: "muted small" }, " (limit)") : null),
        h(
          "span",
          { class: `macro-val ${over ? "status-serious" : ""}` },
          over ? icon("warn", "inline") : null,
          avg == null ? "no data" : `${fmtNutrient(m.key, avg)} ${m.unit} · ${Math.round(pct)}%${over ? " over" : ""}`,
        ),
      ),
      h("div", { class: "meter thin" }, h("div", { class: `meter-fill ${over ? "fill-serious" : "fill-nutrient"}`, style: { width: `${width}%` } })),
    );
  });
  return h(
    "section",
    { class: "card" },
    h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Nutrients vs Daily Value"), h("div", { class: "muted small" }, n ? `Average over ${n} logged day${n === 1 ? "" : "s"}` : "No logged days in this range"))),
    rows,
    h("p", { class: "muted small" }, "Averages use only days where your foods reported that nutrient. Many packaged foods don't list vitamins and minerals, so these can read low."),
  );
}
