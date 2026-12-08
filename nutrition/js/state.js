// App state and data access: settings, goals, diary entries, water, weights
// and the personal food library (recents, favorites, custom foods).

import * as db from "./db.js";
import { todayKey, addDays } from "./dates.js";
import { buildGoals, MACRO_PRESETS } from "./goals.js";
import { nutrientsFor, sumNutrients, cleanNutrients } from "./nutrients.js";

export const state = {
  date: todayKey(),
  tab: "diary",
  settings: null,
  listeners: new Set(),
};

export const DEFAULT_SETTINGS = {
  onboarded: false,
  units: "us",
  profile: { sex: "", age: null, heightCm: null, weightKg: null, activity: "light", rateKgPerWeek: 0 },
  macroPreset: "balanced",
  macroPct: { protein: 25, carbs: 45, fat: 30 },
  goals: { kcal: 2000, protein: 125, carbs: 225, fat: 67, fiber: 28, waterMl: 2500 },
  waterButtons: [237, 500],
  aiKey: "",
  aiModel: "claude-opus-5-5",
  usdaKey: "",
  lastBackupAt: null,
};

export async function loadSettings() {
  const saved = await db.getSetting("settings", {});
  state.settings = { ...DEFAULT_SETTINGS, ...saved, profile: { ...DEFAULT_SETTINGS.profile, ...(saved.profile || {}) } };
  return state.settings;
}

// `quiet` skips the app-wide re-render, for settings that don't change what's
// on screen (re-rendering would replace inputs the user is working in).
export async function saveSettings(patch, { quiet = false } = {}) {
  state.settings = { ...state.settings, ...patch };
  await db.setSetting("settings", state.settings);
  if (!quiet) emit();
  return state.settings;
}

export function recomputeGoals(settings = state.settings, overrides = {}) {
  const preset = MACRO_PRESETS.find((p) => p.key === settings.macroPreset);
  const pct = preset && preset.key !== "custom" ? preset : settings.macroPct;
  return buildGoals(settings.profile, pct, overrides);
}

export function onChange(fn) {
  state.listeners.add(fn);
  return () => state.listeners.delete(fn);
}
export function emit() {
  state.listeners.forEach((fn) => fn());
}

// ---- Diary entries ----

export async function entriesFor(date) {
  const list = await db.byIndex("entries", "date", date);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function entriesBetween(start, end) {
  return db.byDateRange("entries", start, end);
}

export function totals(entries) {
  return sumNutrients(entries.map((e) => e.nutrients));
}

/** Logs `qty` × `unit` of `food` to a meal on a date. */
export async function logFood({ food, qty, unit, meal, date }) {
  const amount = qty * unit.amount;
  const entry = {
    id: db.uid(),
    date,
    meal,
    foodId: food.id,
    name: food.name,
    brand: food.brand || "",
    source: food.source,
    qty,
    unitLabel: unit.label,
    unitAmount: unit.amount,
    amount,
    nutrients: nutrientsFor(food, amount),
    food: snapshot(food),
    createdAt: Date.now(),
  };
  await db.put("entries", entry);
  await rememberFood(food, { qty, unitLabel: unit.label });
  emit();
  return entry;
}

export async function updateEntry(entry, { qty, unit, meal }) {
  const food = entry.food;
  const amount = qty * unit.amount;
  const next = { ...entry, qty, unitLabel: unit.label, unitAmount: unit.amount, amount, meal: meal || entry.meal, nutrients: nutrientsFor(food, amount) };
  await db.put("entries", next);
  emit();
  return next;
}

export async function deleteEntry(entry) {
  await db.del("entries", entry.id);
  emit();
}

export async function restoreEntry(entry) {
  await db.put("entries", entry);
  emit();
}

export async function copyMeal(fromDate, toDate, meal) {
  const src = (await entriesFor(fromDate)).filter((e) => e.meal === meal);
  const now = Date.now();
  const copies = src.map((e, i) => ({ ...e, id: db.uid(), date: toDate, createdAt: now + i }));
  await db.bulkPut("entries", copies);
  emit();
  return copies.length;
}

export async function quickAdd({ name, kcal, protein, carbs, fat, meal, date }) {
  const nutrients = cleanNutrients({ kcal, protein, carbs, fat });
  const food = {
    id: `quick:${db.uid()}`,
    source: "quick",
    name: name || "Quick add",
    baseUnit: "serving",
    baseAmount: 1,
    nutrients,
    servings: [{ label: "serving", amount: 1 }],
  };
  const entry = {
    id: db.uid(),
    date,
    meal,
    foodId: food.id,
    name: food.name,
    brand: "",
    source: "quick",
    qty: 1,
    unitLabel: "serving",
    unitAmount: 1,
    amount: 1,
    nutrients,
    food: snapshot(food),
    createdAt: Date.now(),
  };
  await db.put("entries", entry);
  emit();
  return entry;
}

function snapshot(food) {
  return {
    id: food.id,
    source: food.source,
    name: food.name,
    brand: food.brand || "",
    barcode: food.barcode || null,
    baseUnit: food.baseUnit,
    baseAmount: food.baseAmount,
    nutrients: food.nutrients,
    servings: food.servings || [],
    fdcId: food.fdcId,
  };
}

// ---- Food library ----

// Remember foods the user logs so they show up in Recent and Search instantly.
export async function rememberFood(food, lastPortion) {
  if (food.source === "quick") return;
  const existing = await db.get("foods", food.id);
  const merged = {
    ...(existing || {}),
    ...snapshot(food),
    origin: food.origin || existing?.origin,
    favorite: existing?.favorite || false,
    custom: existing?.custom || food.source === "custom",
    useCount: (existing?.useCount || 0) + (lastPortion ? 1 : 0),
    lastUsedAt: lastPortion ? Date.now() : existing?.lastUsedAt || 0,
    lastPortion: lastPortion || existing?.lastPortion,
  };
  await db.put("foods", merged);
  return merged;
}

export async function saveCustomFood(food) {
  const existing = await db.get("foods", food.id);
  const rec = { ...(existing || {}), ...food, custom: true, lastUsedAt: existing?.lastUsedAt || 0, useCount: existing?.useCount || 0, updatedAt: Date.now() };
  await db.put("foods", rec);
  emit();
  return rec;
}

export async function getFood(id) {
  return db.get("foods", id);
}

export async function deleteFood(id) {
  await db.del("foods", id);
  emit();
}

export async function toggleFavorite(food) {
  const existing = (await db.get("foods", food.id)) || (await rememberFood(food));
  existing.favorite = !existing.favorite;
  await db.put("foods", existing);
  emit();
  return existing.favorite;
}

export async function libraryFoods() {
  return db.all("foods");
}

export async function foodByBarcode(code, variants) {
  for (const c of variants) {
    const hits = await db.byIndex("foods", "barcode", c);
    // Prefer the user's own version (e.g. a label read by AI) over cached DB data.
    const best = hits.find((f) => f.custom) || hits[0];
    if (best) return best;
  }
  return null;
}

export async function recentFoods(limit = 30) {
  const all = await db.all("foods");
  return all
    .filter((f) => f.lastUsedAt > 0)
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .slice(0, limit);
}

// Foods logged at this meal on recent days, ranked by frequency.
export async function frequentForMeal(meal, date, limit = 8) {
  const list = await db.byDateRange("entries", addDays(date, -21), addDays(date, -1));
  const counts = new Map();
  for (const e of list) {
    if (e.meal !== meal || e.source === "quick") continue;
    const c = counts.get(e.foodId) || { n: 0, entry: e };
    c.n++;
    counts.set(e.foodId, c);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, limit).map((c) => c.entry);
}

// ---- Water ----

export async function waterFor(date) {
  const list = await db.byIndex("water", "date", date);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function addWater(date, ml) {
  const rec = { id: db.uid(), date, ml, createdAt: Date.now() };
  await db.put("water", rec);
  emit();
  return rec;
}

export async function deleteWater(id) {
  await db.del("water", id);
  emit();
}

// ---- Weight ----

export async function allWeights() {
  const list = await db.all("weights");
  return list.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export async function setWeight(date, kg) {
  await db.put("weights", { date, kg, createdAt: Date.now() });
  emit();
}

export async function deleteWeight(date) {
  await db.del("weights", date);
  emit();
}

// ---- Backup ----

export async function exportAll() {
  const [foods, entries, water, weights, kv] = await Promise.all(["foods", "entries", "water", "weights", "kv"].map((s) => db.all(s)));
  const settings = kv.find((r) => r.key === "settings")?.value || {};
  // Never put API keys in a backup file.
  const { aiKey, usdaKey, ...safeSettings } = settings;
  return { app: "rio-nutrition", version: 1, exportedAt: new Date().toISOString(), settings: safeSettings, foods, entries, water, weights };
}

export async function importAll(data) {
  if (!data || data.app !== "rio-nutrition") throw new Error("This file isn't a nutrition tracker backup.");
  for (const store of ["foods", "entries", "water", "weights"]) {
    if (Array.isArray(data[store])) await db.bulkPut(store, data[store]);
  }
  if (data.settings) {
    const keep = { aiKey: state.settings.aiKey, usdaKey: state.settings.usdaKey };
    await saveSettings({ ...data.settings, ...keep, onboarded: true });
  }
  emit();
}

export async function wipeAll() {
  await db.clearAll();
  await loadSettings();
  emit();
}
