// Goal math. Every number here is an estimate: equations predict averages for
// groups, and individuals can differ by 10% or more. The adaptive estimate
// (from your own logged intake and weight trend) is usually the better guide
// after a few weeks of consistent logging.

import { addDays, daysBetween } from "./dates.js";

// Commonly used activity multipliers applied to resting metabolic rate.
export const ACTIVITY = [
  { key: "sedentary", label: "Mostly sitting", hint: "Desk job, little exercise", factor: 1.2 },
  { key: "light", label: "Lightly active", hint: "Light exercise 1–3 days/week", factor: 1.375 },
  { key: "moderate", label: "Moderately active", hint: "Exercise 3–5 days/week", factor: 1.55 },
  { key: "very", label: "Very active", hint: "Hard exercise 6–7 days/week", factor: 1.725 },
  { key: "extra", label: "Extremely active", hint: "Physical job plus training", factor: 1.9 },
];

export const MACRO_PRESETS = [
  { key: "balanced", label: "Balanced", protein: 25, carbs: 45, fat: 30 },
  { key: "highProtein", label: "Higher protein", protein: 35, carbs: 35, fat: 30 },
  { key: "lowCarb", label: "Lower carb", protein: 30, carbs: 25, fat: 45 },
  { key: "custom", label: "Custom" },
];

// Approximate energy in 1 kg of body-weight change (~3,500 kcal per lb).
// A rough rule of thumb: real-world change slows over time.
export const KCAL_PER_KG = 7700;

// Mifflin-St Jeor resting metabolic rate (kcal/day).
// "unspecified" uses the midpoint of the male (+5) and female (-161) constants.
export function bmr({ sex, weightKg, heightCm, age }) {
  if (!(weightKg > 0 && heightCm > 0 && age > 0)) return null;
  const s = sex === "male" ? 5 : sex === "female" ? -161 : -78;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + s;
}

export function tdee(profile) {
  const b = bmr(profile);
  if (b == null) return null;
  const a = ACTIVITY.find((x) => x.key === profile.activity) || ACTIVITY[0];
  return b * a.factor;
}

// rateKgPerWeek: negative to lose, positive to gain, 0 to maintain.
export function calorieTarget(profile) {
  const t = tdee(profile);
  if (t == null) return null;
  const adj = ((profile.rateKgPerWeek || 0) * KCAL_PER_KG) / 7;
  return Math.round((t + adj) / 10) * 10;
}

// Commonly cited minimums below which unsupervised dieting is discouraged.
export function lowCalorieWarning(kcal, sex) {
  const floor = sex === "male" ? 1500 : 1200;
  return kcal < floor ? floor : null;
}

// Daily targets from a calorie goal and macro percentages (4/4/9 kcal per g).
export function macroGrams(kcal, pct) {
  return {
    protein: Math.round(((pct.protein / 100) * kcal) / 4),
    carbs: Math.round(((pct.carbs / 100) * kcal) / 4),
    fat: Math.round(((pct.fat / 100) * kcal) / 9),
  };
}

// About 80% of total water comes from drinks. The National Academies' adequate
// intake for total water is 3.7 L (men) and 2.7 L (women); drinks supplied
// roughly 3.0 L and 2.2 L of that. These cover sedentary adults in temperate
// climates; heat and exercise raise needs.
export function defaultWaterMl(sex) {
  if (sex === "male") return 3000;
  if (sex === "female") return 2200;
  return 2500;
}

export function buildGoals(profile, macroPct, overrides = {}) {
  const kcal = overrides.kcal || calorieTarget(profile) || 2000;
  const grams = macroGrams(kcal, macroPct);
  return {
    kcal,
    protein: overrides.protein ?? grams.protein,
    carbs: overrides.carbs ?? grams.carbs,
    fat: overrides.fat ?? grams.fat,
    fiber: overrides.fiber ?? Math.round((kcal / 1000) * 14), // 14 g per 1,000 kcal (Dietary Guidelines)
    waterMl: overrides.waterMl ?? defaultWaterMl(profile.sex),
  };
}

// ---- Weight trend & adaptive expenditure ----

// Exponentially smoothed weight trend (10% weight on each new day), filling
// days without a weigh-in by carrying the trend forward.
export function weightTrend(weights, startKey, endKey) {
  const byDate = new Map(weights.map((w) => [w.date, w.kg]));
  const sorted = [...weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!sorted.length) return [];
  let trend = null;
  const first = sorted[0].date < startKey ? sorted[0].date : startKey;
  const out = [];
  for (let k = first; k <= endKey; k = addDays(k, 1)) {
    const kg = byDate.get(k);
    if (kg != null) trend = trend == null ? kg : trend + 0.1 * (kg - trend);
    if (k >= startKey && trend != null) out.push({ date: k, trend, kg: kg ?? null });
  }
  return out;
}

// Estimates daily energy expenditure from what you ate and how your weight
// trend moved: intake − (trend change × 7,700 kcal/kg) ÷ days.
// Needs ≥ 14 days in the window, ≥ 10 logged days and ≥ 3 weigh-ins.
export function adaptiveTdee({ dailyKcal, weights, endKey, windowDays = 28 }) {
  const startKey = addDays(endKey, -(windowDays - 1));
  const inWindow = weights.filter((w) => w.date >= startKey && w.date <= endKey);
  const logged = Object.entries(dailyKcal).filter(([d, k]) => d >= startKey && d <= endKey && k > 300);
  if (inWindow.length < 3 || logged.length < 10) {
    return { ok: false, loggedDays: logged.length, weighIns: inWindow.length, windowDays };
  }
  const trend = weightTrend(weights, startKey, endKey);
  const firstWeigh = inWindow.map((w) => w.date).sort()[0];
  const t0 = trend.find((t) => t.date >= firstWeigh);
  const t1 = trend[trend.length - 1];
  const span = daysBetween(t0.date, t1.date);
  if (span < 14) return { ok: false, loggedDays: logged.length, weighIns: inWindow.length, windowDays };
  const avgIntake = logged.reduce((s, [, k]) => s + k, 0) / logged.length;
  const kgPerDay = (t1.trend - t0.trend) / span;
  return {
    ok: true,
    tdee: Math.round(avgIntake - kgPerDay * KCAL_PER_KG),
    avgIntake: Math.round(avgIntake),
    kgPerWeek: kgPerDay * 7,
    loggedDays: logged.length,
    weighIns: inWindow.length,
    windowDays,
  };
}

// ---- Units ----

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;

export function displayWeight(kg, units) {
  return units === "us" ? kg / KG_PER_LB : kg;
}
export function weightUnit(units) {
  return units === "us" ? "lb" : "kg";
}
export function toKg(value, units) {
  return units === "us" ? value * KG_PER_LB : value;
}
export function displayWater(ml, units) {
  return units === "us" ? ml / 29.5735295625 : ml;
}
export function waterUnit(units) {
  return units === "us" ? "fl oz" : "ml";
}
export function toMl(value, units) {
  return units === "us" ? value * 29.5735295625 : value;
}
export function fmtWater(ml, units) {
  if (units === "us") return `${Math.round(ml / 29.5735295625)} fl oz`;
  return ml >= 1000 ? `${(ml / 1000).toFixed(ml % 1000 === 0 ? 0 : 1)} L` : `${Math.round(ml)} ml`;
}
