// Claude-powered food entry: meal photos, nutrition-label photos, and plain
// text descriptions. Calls the Claude API directly from this device with the
// user's own API key (stored only in this browser's local database).
//
// The SDK bundle is large, so it is loaded only the first time AI is used.

let sdkPromise;
function loadSdk() {
  sdkPromise ??= import("../vendor/anthropic.js");
  return sdkPromise;
}

export const MODELS = [
  // Rough cost per photo at December 2026 list prices, assuming ~3.5k input
  // tokens (a 1568 px photo is ~2.4k) and 1–3k output tokens including thinking.
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Most capable · roughly 4–8¢ per photo" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Faster · roughly 2–4¢ per photo" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fastest, cheapest · well under 1¢ per photo" },
];
export const DEFAULT_MODEL = "claude-opus-5-5";

const SYSTEM = `You are the nutrition estimator inside a personal food diary app. The user logs what they eat; your output is shown to them for review and then saved as diary entries.

Ground rules:
- Always give your best numeric estimate. Uncertainty belongs in the "confidence" field and the notes, not in refusing to estimate.
- Base values on standard references (USDA FoodData Central style values for generic foods; the printed label when one is visible).
- Estimate portion sizes from visual cues (plate and utensil size, hands, packaging) and state the assumption in "portion", e.g. "about 1 cup (160 g)".
- Account for cooking fats, sauces, dressings and drinks you can see or that the description implies; list them as separate items when they are significant (≥ 40 kcal).
- Keep each item's calories consistent with its macros (≈ 4 kcal/g protein and carbs, 9 kcal/g fat, 7 kcal/g alcohol).
- Use null for a micronutrient only when you cannot estimate it reasonably.
- "notes" is one or two short sentences telling the user what to double-check (hidden oil, portion size, brand differences). No disclaimers about consulting professionals.`;

const MODE_PROMPT = {
  meal: "This photo shows food I'm about to eat or just ate. Identify each distinct food and drink, estimate the portion shown, and estimate its nutrition.",
  text: "Here is a description of what I ate. Split it into separate items, assume typical portions where I didn't give one, and estimate nutrition for each.",
  label:
    'This photo should show a Nutrition Facts (or nutrition information) panel, possibly with the package front. Transcribe the values exactly as printed for ONE serving. If the panel only lists per-100 g/ml values, report those and set serving_description to "100 g" (or "100 ml"). If no nutrition panel is legible, set legible to false and fill the numbers with your best estimate from the product shown.',
};

let schemas;
async function getSchemas() {
  if (schemas) return schemas;
  const { z } = await loadSdk();
  const num = () => z.number();
  const opt = () => z.number().nullable();
  const item = z.object({
    name: z.string().describe("Short food name, e.g. 'Scrambled eggs'"),
    portion: z.string().describe("Portion with household measure and grams, e.g. '2 large eggs (100 g)'"),
    grams: opt().describe("Estimated weight of the portion in grams, null if not meaningful"),
    kcal: num(),
    protein_g: num(),
    carbs_g: num(),
    fat_g: num(),
    fiber_g: opt(),
    sugar_g: opt(),
    sat_fat_g: opt(),
    sodium_mg: opt(),
    potassium_mg: opt(),
    calcium_mg: opt(),
    iron_mg: opt(),
    confidence: z.enum(["high", "medium", "low"]),
  });
  const meal = z.object({
    items: z.array(item),
    notes: z.string(),
  });
  const label = z.object({
    legible: z.boolean().describe("true if a nutrition panel was readable"),
    product_name: z.string(),
    brand: z.string().nullable(),
    serving_description: z.string().describe("Serving size as printed, e.g. '2/3 cup (55 g)'"),
    serving_grams: opt(),
    serving_ml: opt(),
    servings_per_container: opt(),
    per_serving: z.object({
      kcal: num(),
      protein_g: num(),
      carbs_g: num(),
      fat_g: num(),
      fiber_g: opt(),
      sugar_g: opt(),
      added_sugar_g: opt(),
      sat_fat_g: opt(),
      trans_fat_g: opt(),
      cholesterol_mg: opt(),
      sodium_mg: opt(),
      potassium_mg: opt(),
      calcium_mg: opt(),
      iron_mg: opt(),
      vit_d_ug: opt(),
    }),
    notes: z.string(),
  });
  schemas = { meal, label };
  return schemas;
}

export class AiError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

// Downscale before upload: Claude doesn't need more than ~1568 px on the long
// edge, and smaller images cost fewer tokens and upload faster.
export async function prepareImage(file, maxEdge = 1568) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  const data = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(",")[1]);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
  return { media_type: "image/jpeg", data, previewUrl: URL.createObjectURL(blob) };
}

/**
 * @param {object} p
 * @param {"meal"|"label"|"text"} p.mode
 * @param {string} p.apiKey
 * @param {string} [p.model]
 * @param {{media_type:string,data:string}} [p.image]
 * @param {string} [p.text]  description (text mode) or extra context (photo modes)
 * @param {AbortSignal} [p.signal]
 */
export async function analyzeFood({ mode, apiKey, model = DEFAULT_MODEL, image, text = "", signal }) {
  if (!apiKey) throw new AiError("Add your Claude API key in Settings to use AI food entry.", "nokey");
  const [{ Anthropic, betaZodOutputFormat }, s] = await Promise.all([loadSdk(), getSchemas()]);
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 120000 });

  const content = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } });
  let prompt = MODE_PROMPT[mode];
  if (mode === "text") prompt += `\n\n<description>\n${text}\n</description>`;
  else if (text.trim()) prompt += `\n\nExtra context from me: ${text.trim()}`;
  content.push({ type: "text", text: prompt });

  let msg;
  try {
    msg = await client.beta.messages.parse(
      {
        model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(mode === "label" ? s.label : s.meal) },
        system: SYSTEM,
        messages: [{ role: "user", content }],
      },
      { signal },
    );
  } catch (e) {
    throw toAiError(e, Anthropic);
  }

  if (msg.stop_reason === "refusal") {
    throw new AiError("Claude declined to analyze this. Try a different photo or describe the food in words.", "refusal");
  }
  if (msg.stop_reason === "max_tokens") {
    throw new AiError("The answer was cut off. Try fewer foods at a time.", "truncated");
  }
  const out = msg.parsed_output;
  if (!out) throw new AiError("Claude's answer couldn't be read. Please try again.", "parse");
  return { mode, result: out, model: msg.model, usage: msg.usage };
}

function toAiError(e, Anthropic) {
  if (e?.name === "AbortError" || e instanceof Anthropic.APIUserAbortError) return new AiError("Cancelled", "cancelled");
  if (e instanceof Anthropic.AuthenticationError) return new AiError("Your Claude API key was rejected. Check it in Settings.", "auth");
  if (e instanceof Anthropic.PermissionDeniedError) return new AiError("This API key isn't allowed to use that model. Try another model in Settings.", "permission");
  if (e instanceof Anthropic.NotFoundError) return new AiError("That model isn't available to your account. Pick another model in Settings.", "model");
  if (e instanceof Anthropic.PaymentRequiredError) return new AiError("Your Claude API account is out of credit. Add credit in the Claude Console.", "billing");
  if (e instanceof Anthropic.RateLimitError) return new AiError("Rate limit or spend limit reached on your API account. Try again shortly.", "rate");
  if (e instanceof Anthropic.OverloadedError) return new AiError("Claude is busy right now. Try again in a moment.", "overloaded");
  if (e instanceof Anthropic.BadRequestError) return new AiError(`Claude couldn't process the request: ${e.message}`, "bad");
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new AiError("Claude took too long to respond. Try again.", "timeout");
  if (e instanceof Anthropic.APIConnectionError) return new AiError("Couldn't reach Claude. Check your internet connection.", "network");
  if (e instanceof Anthropic.APIError) return new AiError(`Claude API error ${e.status ?? ""}: ${e.message}`, "api");
  return new AiError(e?.message || "Something went wrong talking to Claude.", "unknown");
}

// ---- Convert AI output into app foods ----

const ITEM_MAP = {
  kcal: "kcal",
  protein_g: "protein",
  carbs_g: "carbs",
  fat_g: "fat",
  fiber_g: "fiber",
  sugar_g: "sugar",
  added_sugar_g: "addedSugar",
  sat_fat_g: "satFat",
  trans_fat_g: "transFat",
  cholesterol_mg: "cholesterol",
  sodium_mg: "sodium",
  potassium_mg: "potassium",
  calcium_mg: "calcium",
  iron_mg: "iron",
  vit_d_ug: "vitD",
};

export function mapAiNutrients(obj) {
  const out = {};
  for (const [from, to] of Object.entries(ITEM_MAP)) {
    const v = obj?.[from];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[to] = v;
  }
  return out;
}

// A meal/text item becomes a one-serving food (its nutrients are for the
// portion Claude estimated). If grams are known, the base is grams so the
// user can still adjust the weight.
export function itemToFood(item, uidFn) {
  const nutrients = mapAiNutrients(item);
  const grams = item.grams > 0 ? item.grams : null;
  if (grams) {
    return {
      id: `ai:${uidFn()}`,
      source: "ai",
      name: item.name,
      brand: "",
      baseUnit: "g",
      baseAmount: grams,
      nutrients,
      servings: [{ label: item.portion || `portion (${Math.round(grams)} g)`, amount: grams }],
      aiConfidence: item.confidence,
    };
  }
  return {
    id: `ai:${uidFn()}`,
    source: "ai",
    name: item.name,
    brand: "",
    baseUnit: "serving",
    baseAmount: 1,
    nutrients,
    servings: [{ label: item.portion || "portion", amount: 1 }],
    aiConfidence: item.confidence,
  };
}

export function labelToFood(label, { barcode, uidFn }) {
  const nutrients = mapAiNutrients(label.per_serving);
  const g = label.serving_grams > 0 ? label.serving_grams : null;
  const ml = !g && label.serving_ml > 0 ? label.serving_ml : null;
  const baseUnit = g ? "g" : ml ? "ml" : "serving";
  const amount = g || ml || 1;
  const servings = [{ label: `serving (${label.serving_description || amount + " " + baseUnit})`, amount }];
  if (label.servings_per_container > 1 && baseUnit !== "serving") {
    servings.push({ label: `package (${Math.round(label.servings_per_container * 10) / 10} servings)`, amount: amount * label.servings_per_container });
  }
  return {
    id: barcode ? `custom:${barcode}` : `custom:${uidFn()}`,
    source: "custom",
    origin: "ai-label",
    name: label.product_name || "Scanned product",
    brand: label.brand || "",
    barcode: barcode || null,
    baseUnit,
    baseAmount: amount,
    nutrients,
    servings,
  };
}
