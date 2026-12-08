// Food databases:
//  - Open Food Facts (free, open, crowd-sourced; strong on packaged/barcoded foods)
//  - USDA FoodData Central (free API key; strong on whole/generic foods, plus US
//    branded foods with UPCs)
// Both return nutrients per 100 g (or 100 ml); we keep that as the food's base.

import { barcodeVariants, cleanNutrients, convertMass } from "./nutrients.js";

const OFF = "https://world.openfoodfacts.org";
const OFF_SEARCH = "https://search.openfoodfacts.org/search";
const FDC = "https://api.nal.usda.gov/fdc/v1";

const OFF_FIELDS = [
  "code",
  "product_name",
  "product_name_en",
  "generic_name",
  "brands",
  "quantity",
  "product_quantity",
  "product_quantity_unit",
  "serving_size",
  "serving_quantity",
  "serving_quantity_unit",
  "nutriments",
  "nutrition_data_per",
  "image_front_small_url",
].join(",");

async function getJson(url, { signal, timeoutMs = 12000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (res.status === 404) return { notFound: true, body: await res.json().catch(() => null) };
    if (res.status === 429) throw new Error("The food database is rate-limiting requests. Wait a minute and try again.");
    if (!res.ok) throw new Error(`Food database error (${res.status})`);
    return { body: await res.json() };
  } catch (e) {
    if (e.name === "AbortError") throw new Error(signal?.aborted ? "Cancelled" : "The food database took too long to answer.");
    if (e instanceof TypeError) throw new Error("Couldn't reach the food database. Check your connection.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- Open Food Facts ----------------

// OFF `_100g` / `_serving` fields are normalized to g (mass) and kcal.
const OFF_MAP = [
  ["kcal", "energy-kcal", "kcal"],
  ["protein", "proteins", "g"],
  ["fat", "fat", "g"],
  ["fiber", "fiber", "g"],
  ["sugar", "sugars", "g"],
  ["addedSugar", "added-sugars", "g"],
  ["satFat", "saturated-fat", "g"],
  ["transFat", "trans-fat", "g"],
  ["cholesterol", "cholesterol", "mg"],
  ["sodium", "sodium", "mg"],
  ["potassium", "potassium", "mg"],
  ["calcium", "calcium", "mg"],
  ["iron", "iron", "mg"],
  ["magnesium", "magnesium", "mg"],
  ["vitA", "vitamin-a", "µg"],
  ["vitC", "vitamin-c", "mg"],
  ["vitD", "vitamin-d", "µg"],
];

function offNutrients(nm, suffix) {
  const num = (k) => {
    const v = nm[`${k}${suffix}`];
    const n = typeof v === "string" ? parseFloat(v) : v;
    return Number.isFinite(n) ? n : null;
  };
  const out = {};
  for (const [key, offKey, unit] of OFF_MAP) {
    const v = num(offKey);
    if (v == null) continue;
    out[key] = unit === "kcal" ? v : convertMass(v, "g", unit);
  }
  // "carbohydrates-total" follows the US definition (includes fiber); plain
  // "carbohydrates" may exclude fiber on EU labels. Prefer the total.
  const carbs = num("carbohydrates-total") ?? num("carbohydrates");
  if (carbs != null) out.carbs = carbs;
  if (out.kcal == null) {
    const kj = num("energy-kj") ?? num("energy");
    if (kj != null) out.kcal = kj / 4.184;
  }
  if (out.sodium == null) {
    const salt = num("salt");
    if (salt != null) out.sodium = (salt / 2.5) * 1000; // salt = sodium × 2.5
  }
  return cleanNutrients(out);
}

export function parseOffProduct(p) {
  if (!p) return null;
  const nm = p.nutriments || {};
  const name = (p.product_name || p.product_name_en || p.generic_name || "").trim();
  const brand = String(p.brands || "").split(",")[0].trim();
  const isLiquid = p.product_quantity_unit === "ml" || p.serving_quantity_unit === "ml";
  const baseUnit = isLiquid ? "ml" : "g";
  const servingQty = parseFloat(p.serving_quantity);
  const packageQty = parseFloat(p.product_quantity);

  let nutrients = offNutrients(nm, "_100g");
  let food;
  if (Object.keys(nutrients).length) {
    const servings = [];
    if (servingQty > 0) servings.push({ label: `serving (${p.serving_size || servingQty + " " + baseUnit})`, amount: servingQty });
    if (packageQty > 0 && packageQty !== servingQty) servings.push({ label: `package (${p.quantity || packageQty + " " + baseUnit})`, amount: packageQty });
    food = { baseUnit, baseAmount: 100, nutrients, servings };
  } else {
    // Some products only have per-serving data with an unknown serving weight.
    nutrients = offNutrients(nm, "_serving");
    if (!Object.keys(nutrients).length) return { incomplete: true, barcode: p.code, name, brand };
    food = {
      baseUnit: "serving",
      baseAmount: 1,
      nutrients,
      servings: [{ label: p.serving_size ? `serving (${p.serving_size})` : "serving", amount: 1 }],
    };
  }
  return {
    id: `off:${p.code}`,
    source: "off",
    barcode: p.code,
    name: name || "Unnamed product",
    brand,
    image: p.image_front_small_url || null,
    ...food,
  };
}

export async function offProduct(code, opts) {
  for (const c of barcodeVariants(code)) {
    const { body } = await getJson(`${OFF}/api/v2/product/${encodeURIComponent(c)}.json?fields=${OFF_FIELDS}`, opts);
    if (body && body.status === 1 && body.product) {
      const food = parseOffProduct({ code: c, ...body.product });
      if (food) return food;
    }
  }
  return null;
}

export async function offSearch(query, opts) {
  const q = encodeURIComponent(query);
  // Newer search service first, older full-text search as a fallback.
  try {
    const { body } = await getJson(`${OFF_SEARCH}?q=${q}&page_size=20&langs=en&fields=${OFF_FIELDS}`, opts);
    if (body && Array.isArray(body.hits)) return body.hits.map(parseOffProduct).filter((f) => f && !f.incomplete);
  } catch (e) {
    if (e.message === "Cancelled") throw e;
  }
  const { body } = await getJson(
    `${OFF}/cgi/search.pl?search_terms=${q}&search_simple=1&action=process&json=1&page_size=20&fields=${OFF_FIELDS}`,
    opts,
  );
  return (body?.products || []).map(parseOffProduct).filter((f) => f && !f.incomplete);
}

// ---------------- USDA FoodData Central ----------------

// [our key, FDC nutrient ids (preferred first), FDC nutrient numbers]
const FDC_MAP = [
  ["kcal", [1008, 2048, 2047], ["208", "958", "957"]],
  ["protein", [1003], ["203"]],
  ["fat", [1004], ["204"]],
  ["carbs", [1005, 1050], ["205", "205.2"]],
  ["fiber", [1079], ["291"]],
  ["sugar", [2000, 1063], ["269", "269.3"]],
  ["addedSugar", [1235], ["539"]],
  ["satFat", [1258], ["606"]],
  ["transFat", [1257], ["605"]],
  ["cholesterol", [1253], ["601"]],
  ["sodium", [1093], ["307"]],
  ["potassium", [1092], ["306"]],
  ["calcium", [1087], ["301"]],
  ["iron", [1089], ["303"]],
  ["magnesium", [1090], ["304"]],
  ["vitA", [1106], ["320"]],
  ["vitC", [1162], ["401"]],
  ["vitD", [1114], ["328"]],
];
const OUR_UNIT = { kcal: "kcal", protein: "g", fat: "g", carbs: "g", fiber: "g", sugar: "g", addedSugar: "g", satFat: "g", transFat: "g", cholesterol: "mg", sodium: "mg", potassium: "mg", calcium: "mg", iron: "mg", magnesium: "mg", vitA: "µg", vitC: "mg", vitD: "µg" };

// Search rows are flat ({nutrientId, nutrientNumber, unitName, value});
// detail rows nest them ({nutrient: {id, number, unitName}, amount}).
function fdcRows(list) {
  return (list || [])
    .map((r) => ({
      id: r.nutrient?.id ?? r.nutrientId,
      number: String(r.nutrient?.number ?? r.nutrientNumber ?? "").trim(),
      unit: String(r.nutrient?.unitName ?? r.unitName ?? "").trim(),
      value: r.amount ?? r.value,
    }))
    .filter((r) => Number.isFinite(r.value));
}

export function fdcNutrients(list) {
  const rows = fdcRows(list);
  const out = {};
  for (const [key, ids, numbers] of FDC_MAP) {
    let row = null;
    for (let i = 0; i < ids.length && !row; i++) {
      row = rows.find((r) => (r.id === ids[i] || r.number === numbers[i]) && (key !== "kcal" || /kcal/i.test(r.unit)));
    }
    if (!row) continue;
    const unit = row.unit.toUpperCase();
    if (key === "kcal") out.kcal = row.value;
    else {
      const from = unit === "G" ? "g" : unit === "MG" ? "mg" : unit === "UG" || unit === "µG" || unit === "ΜG" ? "µg" : null;
      if (from) out[key] = convertMass(row.value, from, OUR_UNIT[key]);
    }
  }
  return cleanNutrients(out);
}

function fdcServings(f) {
  const servings = [];
  const unit = String(f.servingSizeUnit || "").toLowerCase();
  if (f.servingSize > 0 && (unit === "g" || unit === "grm" || unit === "ml" || unit === "mlt")) {
    const label = f.householdServingFullText ? `serving (${f.householdServingFullText})` : `serving (${f.servingSize} ${unit.startsWith("m") ? "ml" : "g"})`;
    servings.push({ label, amount: f.servingSize });
  }
  for (const m of f.foodMeasures || []) {
    if (m.gramWeight > 0 && m.disseminationText && !/quantity not specified/i.test(m.disseminationText)) {
      servings.push({ label: `${m.disseminationText} (${Math.round(m.gramWeight)} g)`, amount: m.gramWeight });
    }
  }
  for (const p of f.foodPortions || []) {
    if (!(p.gramWeight > 0)) continue;
    const unitName = p.measureUnit?.name && p.measureUnit.name !== "undetermined" ? p.measureUnit.name : "";
    // Drop long qualifiers, e.g. 'medium (7" to 7-7/8" long)' becomes 'medium'.
    const modifier = /^\d+$/.test(p.modifier || "") ? "" : String(p.modifier || "").replace(/\s*\([^)]*\)/g, "").trim();
    const desc = p.portionDescription || [p.amount, unitName, modifier].filter(Boolean).join(" ") || "portion";
    if (/quantity not specified/i.test(desc)) continue;
    servings.push({ label: `${desc} (${Math.round(p.gramWeight)} g)`, amount: p.gramWeight });
  }
  const seen = new Set();
  return servings.filter((s) => (seen.has(s.label) ? false : seen.add(s.label)));
}

function titleCase(s) {
  // USDA branded names are often ALL CAPS.
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}

export function parseFdcFood(f) {
  const nutrients = fdcNutrients(f.foodNutrients);
  if (!Object.keys(nutrients).length) return null;
  const unit = String(f.servingSizeUnit || "").toLowerCase();
  const baseUnit = f.dataType === "Branded" && (unit === "ml" || unit === "mlt") ? "ml" : "g";
  return {
    id: `usda:${f.fdcId}`,
    source: "usda",
    fdcId: f.fdcId,
    dataType: f.dataType,
    barcode: f.gtinUpc || null,
    name: titleCase(String(f.description || "Food").trim()),
    brand: titleCase(String(f.brandName || f.brandOwner || "").trim()),
    baseUnit,
    baseAmount: 100,
    nutrients,
    servings: fdcServings(f),
  };
}

function fdcKey(userKey) {
  return encodeURIComponent(userKey || "DEMO_KEY");
}

function fdcError(e) {
  if (/rate-limiting|\(403\)|\(429\)/.test(e.message)) {
    return new Error("USDA search limit reached. Add your own free USDA API key in Settings for much higher limits.");
  }
  return e;
}

export async function fdcSearch(query, apiKey, { dataTypes = ["Foundation", "SR Legacy", "Survey (FNDDS)"], pageSize = 25, ...opts } = {}) {
  const url = `${FDC}/foods/search?api_key=${fdcKey(apiKey)}&query=${encodeURIComponent(query)}&pageSize=${pageSize}&dataType=${encodeURIComponent(dataTypes.join(","))}`;
  try {
    const { body } = await getJson(url, opts);
    return (body?.foods || []).map(parseFdcFood).filter(Boolean);
  } catch (e) {
    throw fdcError(e);
  }
}

// Full record, which carries household portions (cups, slices, pieces).
export async function fdcDetail(fdcId, apiKey, opts) {
  try {
    const { body, notFound } = await getJson(`${FDC}/food/${encodeURIComponent(fdcId)}?api_key=${fdcKey(apiKey)}`, opts);
    if (notFound || !body) return null;
    return parseFdcFood(body);
  } catch (e) {
    throw fdcError(e);
  }
}

// US branded foods by UPC: accept only an exact GTIN match.
export async function fdcBarcode(code, apiKey, opts) {
  const strip = (s) => String(s || "").replace(/^0+/, "");
  const wanted = new Set(barcodeVariants(code).map(strip));
  const foods = await fdcSearch(code, apiKey, { dataTypes: ["Branded"], pageSize: 10, ...opts });
  const hit = foods.find((f) => f.barcode && wanted.has(strip(f.barcode)));
  return hit ? { ...hit, barcode: code } : null;
}

// Barcode lookup across both databases.
export async function lookupBarcode(code, usdaKey, opts) {
  let offError = null;
  try {
    const off = await offProduct(code, opts);
    if (off && !off.incomplete) return off;
  } catch (e) {
    if (e.message === "Cancelled") throw e;
    offError = e;
  }
  try {
    const usda = await fdcBarcode(code, usdaKey, opts);
    if (usda) return usda;
  } catch (e) {
    if (e.message === "Cancelled") throw e;
    if (offError) throw offError;
  }
  if (offError) throw offError;
  return null;
}
