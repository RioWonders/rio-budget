// Nutrient catalogue, Daily Values and the math for scaling a food to a portion.
//
// Daily Values are the FDA's current label reference amounts for adults and
// children 4+ (2,000 kcal reference diet). `limit: true` marks nutrients where
// the DV is a ceiling to stay under rather than a target to reach.

export const NUTRIENTS = [
  { key: "kcal", label: "Calories", unit: "kcal", group: "energy" },
  { key: "protein", label: "Protein", unit: "g", dv: 50, group: "macro" },
  { key: "carbs", label: "Carbohydrates", unit: "g", dv: 275, group: "macro" },
  { key: "fat", label: "Fat", unit: "g", dv: 78, group: "macro" },
  { key: "fiber", label: "Fiber", unit: "g", dv: 28, group: "carb" },
  { key: "sugar", label: "Total sugars", unit: "g", group: "carb" },
  { key: "addedSugar", label: "Added sugars", unit: "g", dv: 50, limit: true, group: "carb" },
  { key: "satFat", label: "Saturated fat", unit: "g", dv: 20, limit: true, group: "fat" },
  { key: "transFat", label: "Trans fat", unit: "g", group: "fat" },
  { key: "cholesterol", label: "Cholesterol", unit: "mg", dv: 300, limit: true, group: "fat" },
  { key: "sodium", label: "Sodium", unit: "mg", dv: 2300, limit: true, group: "mineral" },
  { key: "potassium", label: "Potassium", unit: "mg", dv: 4700, group: "mineral" },
  { key: "calcium", label: "Calcium", unit: "mg", dv: 1300, group: "mineral" },
  { key: "iron", label: "Iron", unit: "mg", dv: 18, group: "mineral" },
  { key: "magnesium", label: "Magnesium", unit: "mg", dv: 420, group: "mineral" },
  { key: "vitA", label: "Vitamin A", unit: "µg", dv: 900, group: "vitamin" },
  { key: "vitC", label: "Vitamin C", unit: "mg", dv: 90, group: "vitamin" },
  { key: "vitD", label: "Vitamin D", unit: "µg", dv: 20, group: "vitamin" },
];

export const NUTRIENT = Object.fromEntries(NUTRIENTS.map((n) => [n.key, n]));
export const MICROS = NUTRIENTS.filter((n) => !["kcal", "protein", "carbs", "fat"].includes(n.key));

export const MEALS = [
  { key: "breakfast", label: "Breakfast" },
  { key: "lunch", label: "Lunch" },
  { key: "dinner", label: "Dinner" },
  { key: "snacks", label: "Snacks" },
];

export const G_PER_OZ = 28.349523125;
export const ML_PER_FLOZ = 29.5735295625;

// Convert an amount in `from` unit to this app's canonical unit for a nutrient.
const MASS_IN_G = { g: 1, mg: 1e-3, "µg": 1e-6, ug: 1e-6, mcg: 1e-6 };
export function convertMass(value, from, to) {
  const f = MASS_IN_G[String(from).toLowerCase().replace("μ", "µ")];
  const t = MASS_IN_G[to];
  if (f == null || t == null) return null;
  return (value * f) / t;
}

export function emptyNutrients() {
  return {};
}

// Keep only finite, non-negative numbers for known nutrient keys.
export function cleanNutrients(obj) {
  const out = {};
  for (const n of NUTRIENTS) {
    const v = Number(obj?.[n.key]);
    if (obj?.[n.key] !== null && obj?.[n.key] !== undefined && obj?.[n.key] !== "" && Number.isFinite(v) && v >= 0) {
      out[n.key] = v;
    }
  }
  return out;
}

export function scaleNutrients(nutrients, factor) {
  const out = {};
  for (const [k, v] of Object.entries(nutrients || {})) {
    if (Number.isFinite(v)) out[k] = v * factor;
  }
  return out;
}

export function sumNutrients(list) {
  const out = {};
  for (const n of list) {
    for (const [k, v] of Object.entries(n || {})) {
      if (Number.isFinite(v)) out[k] = (out[k] || 0) + v;
    }
  }
  return out;
}

// A food stores nutrients per `baseAmount` of `baseUnit` ("g", "ml" or "serving").
// An entry records how much of that base unit was eaten.
export function nutrientsFor(food, amountInBase) {
  const base = food.baseAmount || 100;
  return scaleNutrients(food.nutrients, amountInBase / base);
}

// Units offered in the portion picker for a food.
export function unitOptions(food) {
  const opts = (food.servings || [])
    .filter((s) => s && s.amount > 0 && s.label)
    .map((s) => ({ label: s.label, amount: s.amount }));
  if (food.baseUnit === "g") {
    opts.push({ label: "g", amount: 1 }, { label: "oz", amount: G_PER_OZ });
  } else if (food.baseUnit === "ml") {
    opts.push({ label: "ml", amount: 1 }, { label: "fl oz", amount: ML_PER_FLOZ });
  } else if (!opts.length) {
    opts.push({ label: "serving", amount: 1 });
  }
  return opts;
}

export function defaultPortion(food) {
  const opts = unitOptions(food);
  const serving = opts[0];
  if (food.lastPortion) {
    const match = opts.find((o) => o.label === food.lastPortion.unitLabel);
    if (match) return { qty: food.lastPortion.qty, unit: match };
  }
  if (serving && !["g", "oz", "ml", "fl oz"].includes(serving.label)) return { qty: 1, unit: serving };
  const grams = opts.find((o) => o.label === "g" || o.label === "ml");
  return { qty: 100, unit: grams || serving };
}

// ---- Formatting ----

export function fmt(value, digits = 0) {
  if (value == null || !Number.isFinite(value)) return "–";
  return value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

// Sensible precision per unit: whole kcal/mg, one decimal for small grams.
export function fmtNutrient(key, value) {
  const n = NUTRIENT[key];
  if (value == null || !Number.isFinite(value)) return "–";
  if (!n) return fmt(value, 1);
  if (n.unit === "kcal") return fmt(Math.round(value));
  if (n.unit === "g") return fmt(value, value < 10 ? 1 : 0);
  return fmt(value, value < 10 ? 1 : 0);
}

export function fmtQty(q) {
  if (!Number.isFinite(q)) return "";
  const r = Math.round(q * 100) / 100;
  return String(r);
}

export function percentDV(key, value) {
  const n = NUTRIENT[key];
  if (!n?.dv || !Number.isFinite(value)) return null;
  return (value / n.dv) * 100;
}

// Validates a GTIN (EAN-8, UPC-A, EAN-13, GTIN-14) check digit.
export function validGtin(code) {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop();
  let sum = 0;
  digits.reverse().forEach((d, i) => {
    sum += d * (i % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10 === check;
}

// Expands an 8-digit UPC-E code to its 12-digit UPC-A form.
export function upcEtoA(upce) {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0];
  const d = upce.slice(1, 7);
  const check = upce[7];
  const last = d[5];
  let body;
  if ("012".includes(last)) body = d[0] + d[1] + last + "0000" + d[2] + d[3] + d[4];
  else if (last === "3") body = d[0] + d[1] + d[2] + "00000" + d[3] + d[4];
  else if (last === "4") body = d[0] + d[1] + d[2] + d[3] + "00000" + d[4];
  else body = d[0] + d[1] + d[2] + d[3] + d[4] + "0000" + last;
  return ns + body + check;
}

// Barcode spellings worth trying: as scanned, with/without the leading 0 that
// turns a 12-digit UPC-A into a 13-digit EAN-13, and UPC-E expanded.
export function barcodeVariants(code) {
  const c = String(code).replace(/\D/g, "");
  const out = new Set([c]);
  if (c.length === 12) out.add("0" + c);
  if (c.length === 13 && c.startsWith("0")) out.add(c.slice(1));
  if (c.length === 8) {
    const a = upcEtoA(c);
    if (a) {
      out.add(a);
      out.add("0" + a);
    }
  }
  return [...out];
}
