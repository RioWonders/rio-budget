// Settings, goal editor and first-run onboarding.

import { h, icon, openSheet, segmented, field, numberInput, toast, confirmDialog, spinner, add } from "../ui.js";
import { state, saveSettings, recomputeGoals, exportAll, importAll, wipeAll, entriesBetween } from "../state.js";
import { ACTIVITY, MACRO_PRESETS, calorieTarget, tdee, bmr, lowCalorieWarning, macroGrams, KG_PER_LB, CM_PER_IN, displayWeight, weightUnit, fmtWater, toMl, displayWater, waterUnit } from "../goals.js";
import { MODELS, analyzeFood } from "../ai.js";
import { fmt } from "../nutrients.js";
import { todayKey } from "../dates.js";

// ---------------- Profile form (shared by onboarding and goal editor) ----------------

function rateOptions(units) {
  const lb = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5];
  const kg = [-0.75, -0.5, -0.25, 0, 0.25, 0.5];
  return units === "us"
    ? lb.map((v) => ({ kg: v * KG_PER_LB, label: v === 0 ? "Maintain weight" : `${v < 0 ? "Lose" : "Gain"} ${Math.abs(v)} lb / week` }))
    : kg.map((v) => ({ kg: v, label: v === 0 ? "Maintain weight" : `${v < 0 ? "Lose" : "Gain"} ${Math.abs(v)} kg / week` }));
}

function bodyFields(draft, onInput) {
  const u = draft.units;
  const p = draft.profile;
  const age = numberInput({ value: p.age ?? "", placeholder: "30", inputmode: "numeric", "aria-label": "Age" });
  age.addEventListener("input", () => ((p.age = parseFloat(age.value) || null), onInput()));

  let heightEl;
  if (u === "us") {
    const totalIn = p.heightCm ? p.heightCm / CM_PER_IN : null;
    const ft = numberInput({ value: totalIn ? Math.floor(totalIn / 12) : "", placeholder: "5", inputmode: "numeric", "aria-label": "Height feet" });
    const inch = numberInput({ value: totalIn ? Math.round(totalIn % 12) : "", placeholder: "6", inputmode: "numeric", "aria-label": "Height inches" });
    const upd = () => {
      const f = parseFloat(ft.value) || 0;
      const i = parseFloat(inch.value) || 0;
      p.heightCm = f || i ? (f * 12 + i) * CM_PER_IN : null;
      onInput();
    };
    ft.addEventListener("input", upd);
    inch.addEventListener("input", upd);
    heightEl = h("div", { class: "row gap" }, h("label", { class: "suffix" }, ft, h("span", {}, "ft")), h("label", { class: "suffix" }, inch, h("span", {}, "in")));
  } else {
    const cm = numberInput({ value: p.heightCm ? Math.round(p.heightCm) : "", placeholder: "170", "aria-label": "Height cm" });
    cm.addEventListener("input", () => ((p.heightCm = parseFloat(cm.value) || null), onInput()));
    heightEl = h("label", { class: "suffix" }, cm, h("span", {}, "cm"));
  }

  const w = numberInput({ value: p.weightKg ? displayWeight(p.weightKg, u).toFixed(1) : "", placeholder: u === "us" ? "160" : "72", "aria-label": "Weight" });
  w.addEventListener("input", () => {
    const v = parseFloat(w.value);
    p.weightKg = v > 0 ? (u === "us" ? v * KG_PER_LB : v) : null;
    onInput();
  });

  return [
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Sex (used in the calorie formula)"), segmented(
      [
        { value: "female", label: "Female" },
        { value: "male", label: "Male" },
        { value: "unspecified", label: "Prefer not to say" },
      ],
      p.sex || "",
      (v) => ((p.sex = v), onInput()),
    )),
    h("div", { class: "grid2" }, field("Age", age), h("div", { class: "field" }, h("span", { class: "field-label" }, "Height"), heightEl)),
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Current weight"), h("label", { class: "suffix" }, w, h("span", {}, weightUnit(u)))),
  ];
}

function activityFields(draft, onInput) {
  const p = draft.profile;
  const list = h(
    "div",
    { class: "choice-list", role: "radiogroup", "aria-label": "Activity level" },
    ACTIVITY.map((a) =>
      h(
        "label",
        { class: "choice" },
        h("input", { type: "radio", name: "activity", value: a.key, checked: p.activity === a.key, onchange: () => ((p.activity = a.key), onInput()) }),
        h("span", {}, h("strong", {}, a.label), h("small", {}, a.hint)),
      ),
    ),
  );
  const rates = rateOptions(draft.units);
  const sel = h("select", { "aria-label": "Goal" }, rates.map((r, i) => h("option", { value: String(i) }, r.label)));
  const idx = rates.reduce((best, r, i) => (Math.abs(r.kg - (p.rateKgPerWeek || 0)) < Math.abs(rates[best].kg - (p.rateKgPerWeek || 0)) ? i : best), 0);
  sel.value = String(idx);
  sel.addEventListener("change", () => ((p.rateKgPerWeek = rates[Number(sel.value)].kg), onInput()));
  return [h("div", { class: "field" }, h("span", { class: "field-label" }, "Activity level"), list), field("Goal", sel)];
}

function planSummary(draft) {
  const p = draft.profile;
  const box = h("div", { class: "plan" });
  const b = bmr(p);
  if (b == null) {
    box.append(h("p", { class: "muted" }, "Fill in age, height and weight to calculate a target. Until then the app uses 2,000 kcal."));
    return box;
  }
  const kcal = calorieTarget(p);
  const pct = draft.macroPreset === "custom" ? draft.macroPct : MACRO_PRESETS.find((m) => m.key === draft.macroPreset);
  const g = macroGrams(kcal, pct);
  const floor = lowCalorieWarning(kcal, p.sex);
  add(box,
    h("div", { class: "plan-kcal" }, h("strong", {}, fmt(kcal)), h("span", {}, " kcal / day")),
    h("p", { class: "muted small" }, `Resting burn ≈ ${fmt(Math.round(b))} kcal (Mifflin-St Jeor), × activity ≈ ${fmt(Math.round(tdee(p)))} kcal/day to maintain. The resting formula lands within 10% of measured values for most adults studied but can miss for individuals, and the activity factor adds more uncertainty. After a few weeks, Trends estimates your real burn from your own data.`),
    h("div", { class: "plan-macros" }, h("span", { class: "m m-p" }, `Protein ${g.protein} g`), h("span", { class: "m m-c" }, `Carbs ${g.carbs} g`), h("span", { class: "m m-f" }, `Fat ${g.fat} g`)),
    floor ? h("p", { class: "warn-text" }, icon("warn", "inline"), `This is below ${fmt(floor)} kcal, a commonly cited minimum without medical supervision. Consider a slower rate.`) : null,
  );
  return box;
}

function macroFields(draft, onInput) {
  const custom = h("div", { class: "grid3", hidden: draft.macroPreset !== "custom" });
  const inputs = ["protein", "carbs", "fat"].map((k) => {
    const inp = numberInput({ value: draft.macroPct[k], "aria-label": `${k} percent` });
    inp.addEventListener("input", () => ((draft.macroPct[k] = parseFloat(inp.value) || 0), onInput()));
    custom.append(field(`${k[0].toUpperCase() + k.slice(1)} %`, inp));
    return inp;
  });
  void inputs;
  const sel = h(
    "select",
    { "aria-label": "Macro split" },
    MACRO_PRESETS.map((m) => h("option", { value: m.key }, m.key === "custom" ? "Custom split" : `${m.label} (${m.protein}% protein, ${m.carbs}% carbs, ${m.fat}% fat)`)),
  );
  sel.value = draft.macroPreset;
  sel.addEventListener("change", () => {
    draft.macroPreset = sel.value;
    custom.hidden = sel.value !== "custom";
    onInput();
  });
  return [field("Macro split", sel), custom];
}

// ---------------- Onboarding ----------------

export function openOnboarding({ onDone } = {}) {
  const draft = structuredClone({ units: state.settings.units, profile: state.settings.profile, macroPreset: state.settings.macroPreset, macroPct: state.settings.macroPct });
  if (!draft.profile.sex) draft.profile.sex = "";
  let step = 0;
  const sheet = openSheet({ title: "Welcome", full: true, className: "onboarding", onClose: () => onDone?.() });

  const finish = async (skip) => {
    const patch = { onboarded: true, units: draft.units, profile: draft.profile, macroPreset: draft.macroPreset, macroPct: draft.macroPct };
    const s = { ...state.settings, ...patch };
    patch.goals = skip && bmr(draft.profile) == null ? state.settings.goals : recomputeGoals(s);
    await saveSettings(patch);
    sheet.close();
  };

  const render = () => {
    const live = h("div", {});
    const refresh = () => live.replaceChildren(planSummary(draft));
    if (step === 0) {
      sheet.setTitle("Let's set your daily targets");
      sheet.setContent(
        h("p", { class: "muted" }, "A few details give you a personal calorie and macro target. Everything stays on this phone."),
        h("div", { class: "field" }, h("span", { class: "field-label" }, "Units"), segmented([{ value: "us", label: "US (lb, ft, fl oz)" }, { value: "metric", label: "Metric (kg, cm, ml)" }], draft.units, (v) => ((draft.units = v), render()))),
        ...bodyFields(draft, () => {}),
      );
      sheet.setActions(
        h("button", { class: "btn btn-ghost", onclick: () => finish(true) }, "Skip for now"),
        h(
          "button",
          {
            class: "btn btn-primary grow",
            onclick: () => {
              const p = draft.profile;
              if (!p.sex || !(p.age > 0) || !(p.heightCm > 0) || !(p.weightKg > 0)) return toast("Fill in all fields, or tap Skip.");
              if (p.age < 18) toast("These formulas are for adults. Teens' needs differ; check with a doctor or dietitian.", { ms: 6000 });
              step = 1;
              render();
            },
          },
          "Next",
        ),
      );
    } else if (step === 1) {
      sheet.setTitle("Activity & goal");
      sheet.setContent(...activityFields(draft, refresh), live);
      refresh();
      sheet.setActions(h("button", { class: "btn btn-ghost", onclick: () => ((step = 0), render()) }, "Back"), h("button", { class: "btn btn-primary grow", onclick: () => ((step = 2), render()) }, "Next"));
    } else {
      sheet.setTitle("Your plan");
      sheet.setContent(
        live,
        ...macroFields(draft, refresh),
        h("p", { class: "muted small" }, `Water goal: ${fmtWater(recomputeGoals({ ...state.settings, ...draft }).waterMl, draft.units)} a day from drinks. You can change any target later in Settings.`),
        h("p", { class: "muted small" }, "These are estimates, not medical advice. If you're pregnant, nursing, managing a health condition, or have a history of disordered eating, set targets with a professional."),
      );
      refresh();
      sheet.setActions(h("button", { class: "btn btn-ghost", onclick: () => ((step = 1), render()) }, "Back"), h("button", { class: "btn btn-primary grow", onclick: () => finish(false) }, "Start tracking"));
    }
  };
  render();
}

// ---------------- Goal editor ----------------

function openGoalEditor() {
  const draft = structuredClone({ units: state.settings.units, profile: state.settings.profile, macroPreset: state.settings.macroPreset, macroPct: state.settings.macroPct });
  const g = state.settings.goals;
  const u = state.settings.units;
  const kcal = numberInput({ value: g.kcal });
  const protein = numberInput({ value: g.protein });
  const carbs = numberInput({ value: g.carbs });
  const fat = numberInput({ value: g.fat });
  const fiber = numberInput({ value: g.fiber });
  const water = numberInput({ value: Math.round(displayWater(g.waterMl, u)) });
  const live = h("div", {});
  // Typing a calorie goal re-splits protein/carbs/fat/fiber to match it
  // (each can still be overridden afterwards).
  kcal.addEventListener("input", () => {
    const k = parseFloat(kcal.value);
    if (!(k > 0)) return;
    const preset = MACRO_PRESETS.find((p) => p.key === draft.macroPreset);
    const grams = macroGrams(k, preset && preset.key !== "custom" ? preset : draft.macroPct);
    protein.value = grams.protein;
    carbs.value = grams.carbs;
    fat.value = grams.fat;
    fiber.value = Math.round((k / 1000) * 14);
  });
  const recalc = () => {
    live.replaceChildren(planSummary(draft));
    if (bmr(draft.profile) == null) return;
    const ng = recomputeGoals({ ...state.settings, ...draft });
    kcal.value = ng.kcal;
    protein.value = ng.protein;
    carbs.value = ng.carbs;
    fat.value = ng.fat;
    fiber.value = ng.fiber;
  };
  const sheet = openSheet({
    title: "Goals",
    full: true,
    content: [
      h("h3", { class: "section-title" }, "About you"),
      ...bodyFields(draft, recalc),
      ...activityFields(draft, recalc),
      ...macroFields(draft, recalc),
      live,
      h("h3", { class: "section-title" }, "Daily targets"),
      h("p", { class: "muted small" }, "Calculated from the details above. You can type your own numbers too."),
      h("div", { class: "grid2" }, field("Calories", kcal), field("Fiber g", fiber), field("Protein g", protein), field("Carbs g", carbs), field("Fat g", fat), field(`Water (${waterUnit(u)})`, water)),
    ],
  });
  live.replaceChildren(planSummary(draft));
  sheet.setActions(
    h(
      "button",
      {
        class: "btn btn-primary grow",
        onclick: async () => {
          const num = (el, fb) => (parseFloat(el.value) > 0 ? Math.round(parseFloat(el.value)) : fb);
          await saveSettings({
            profile: draft.profile,
            macroPreset: draft.macroPreset,
            macroPct: draft.macroPct,
            goals: {
              kcal: num(kcal, g.kcal),
              protein: num(protein, g.protein),
              carbs: num(carbs, g.carbs),
              fat: num(fat, g.fat),
              fiber: num(fiber, g.fiber),
              waterMl: parseFloat(water.value) > 0 ? Math.round(toMl(parseFloat(water.value), u)) : g.waterMl,
            },
          });
          sheet.close();
          toast("Goals saved");
        },
      },
      "Save goals",
    ),
  );
}

// ---------------- Settings page ----------------

export function renderSettings(root) {
  const s = state.settings;
  const g = s.goals;

  const keyInput = h("input", { type: "password", value: s.aiKey || "", placeholder: "sk-ant-…", autocomplete: "off", spellcheck: false, "aria-label": "Claude API key" });
  const showKey = h("button", { class: "link-btn", type: "button", onclick: () => ((keyInput.type = keyInput.type === "password" ? "text" : "password"), (showKey.textContent = keyInput.type === "password" ? "Show" : "Hide")) }, "Show");
  const modelSel = h("select", { "aria-label": "Claude model" }, MODELS.map((m) => h("option", { value: m.id }, `${m.label} — ${m.note}`)));
  modelSel.value = s.aiModel;
  const aiStatus = h("div", { class: "small" });
  const usdaInput = h("input", { type: "password", value: s.usdaKey || "", placeholder: "DEMO_KEY (shared, low limit)", autocomplete: "off", "aria-label": "USDA API key" });
  const importInput = h("input", { type: "file", accept: "application/json,.json", hidden: true });

  keyInput.addEventListener("change", async () => {
    await saveSettings({ aiKey: keyInput.value.trim() }, { quiet: true });
    toast(keyInput.value.trim() ? "API key saved on this device" : "API key removed");
  });
  modelSel.addEventListener("change", () => saveSettings({ aiModel: modelSel.value }, { quiet: true }));
  usdaInput.addEventListener("change", async () => {
    await saveSettings({ usdaKey: usdaInput.value.trim() }, { quiet: true });
    toast("USDA key saved");
  });

  const testAi = async () => {
    if (keyInput.value.trim() !== state.settings.aiKey) await saveSettings({ aiKey: keyInput.value.trim() }, { quiet: true });
    aiStatus.replaceChildren(spinner("Testing…"));
    try {
      const { result } = await analyzeFood({ mode: "text", apiKey: state.settings.aiKey, model: state.settings.aiModel, text: "1 medium banana" });
      const item = result.items[0];
      aiStatus.replaceChildren(h("span", { class: "ok-text" }, icon("check", "inline"), `Working. "1 medium banana" ≈ ${Math.round(item?.kcal ?? 0)} kcal.`));
    } catch (e) {
      aiStatus.replaceChildren(h("span", { class: "error" }, e.message));
    }
  };

  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!(await confirmDialog("Import this backup? Matching entries are replaced; everything else is kept.", { okText: "Import" }))) return;
      await importAll(data);
      toast("Backup imported");
    } catch (e) {
      toast(e.message || "Couldn't read that file.");
    }
  });

  const lastBackup = s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleDateString() : "never";

  root.replaceChildren(
    h("h1", { class: "page-title" }, "Settings"),
    h(
      "section",
      { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "Daily goals"), h("button", { class: "btn btn-sm btn-ghost", onclick: openGoalEditor }, "Edit")),
      h(
        "div",
        { class: "goal-grid" },
        goalItem("Calories", fmt(g.kcal)),
        goalItem("Protein", `${g.protein} g`),
        goalItem("Carbs", `${g.carbs} g`),
        goalItem("Fat", `${g.fat} g`),
        goalItem("Fiber", `${g.fiber} g`),
        goalItem("Water", fmtWater(g.waterMl, s.units)),
      ),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "Units"),
      segmented([{ value: "us", label: "US" }, { value: "metric", label: "Metric" }], s.units, (v) => saveSettings({ units: v })),
    ),
    h(
      "section",
      { class: "card", id: "ai" },
      h("h2", {}, icon("sparkle", "inline"), "AI food entry (Claude)"),
      h("p", { class: "muted small" }, "Snap a meal, read a nutrition label, or describe food in words. Uses your own Claude API key, billed per use by Anthropic (separate from a Claude.ai subscription). The key is stored only on this device and sent only to Anthropic."),
      field("Claude API key", h("div", { class: "row gap" }, keyInput, showKey), "Create one at platform.claude.com → API keys. Tip: put it in its own workspace with a monthly spend limit."),
      field("Model", modelSel, "Cost per photo is a rough estimate and depends on the photo and answer length."),
      h("div", { class: "row gap" }, h("button", { class: "btn btn-ghost btn-sm", onclick: testAi }, "Test key"), aiStatus),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "USDA food search"),
      h("p", { class: "muted small" }, "Generic foods (fruit, meat, rice…) come from USDA FoodData Central. The built-in shared key allows only about 30 searches an hour and 50 a day. A free personal key raises that to 1,000 an hour."),
      field("USDA API key (optional)", usdaInput, "Free at api.data.gov/signup"),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "Your data"),
      h("p", { class: "muted small" }, `Everything is stored on this device only. Export a backup now and then so a lost phone or cleared browser data doesn't lose your history. Last backup: ${lastBackup}.`),
      h(
        "div",
        { class: "stack" },
        h("button", { class: "btn btn-ghost", onclick: doExport }, icon("download"), "Export backup (JSON)"),
        h("button", { class: "btn btn-ghost", onclick: doCsv }, icon("download"), "Export diary as spreadsheet (CSV)"),
        h("button", { class: "btn btn-ghost", onclick: () => importInput.click() }, icon("upload"), "Import backup"),
        h("button", { class: "btn btn-ghost", onclick: () => openOnboarding() }, "Redo setup"),
        h(
          "button",
          {
            class: "btn btn-ghost danger-text",
            onclick: async () => {
              if (await confirmDialog("Delete ALL diary entries, foods, water, weights and settings on this device? This can't be undone.", { okText: "Delete everything", danger: true })) {
                await wipeAll();
                toast("All data deleted");
                // Open setup after the tab switch, which closes open sheets.
                window.addEventListener("hashchange", () => openOnboarding(), { once: true });
                location.hash = "#diary";
              }
            },
          },
          icon("trash"),
          "Delete all data",
        ),
      ),
      importInput,
    ),
    h(
      "section",
      { class: "card about" },
      h("h2", {}, "About"),
      h("p", { class: "small" }, "Food data from ", h("a", { href: "https://world.openfoodfacts.org", target: "_blank", rel: "noopener" }, "Open Food Facts"), " (Open Database License) and ", h("a", { href: "https://fdc.nal.usda.gov", target: "_blank", rel: "noopener" }, "USDA FoodData Central"), " (public domain)."),
      h("p", { class: "muted small" }, "Calorie and nutrient numbers are estimates. This app isn't medical advice."),
    ),
  );
}

function goalItem(label, value) {
  return h("div", { class: "goal-item" }, h("span", { class: "tile-label" }, label), h("strong", {}, value));
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function doExport() {
  const data = await exportAll();
  download(`nutrition-backup-${todayKey()}.json`, JSON.stringify(data), "application/json");
  await saveSettings({ lastBackupAt: Date.now() });
  toast("Backup downloaded");
}

async function doCsv() {
  const entries = await entriesBetween("0000-00-00", "9999-99-99");
  const cols = ["kcal", "protein", "carbs", "fat", "fiber", "sugar", "addedSugar", "satFat", "sodium", "potassium", "calcium", "iron", "vitD"];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    // Guard against spreadsheet formula injection from food names.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = [["date", "meal", "food", "brand", "amount", "unit", ...cols].join(",")];
  entries
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1))
    .forEach((e) => rows.push([e.date, e.meal, e.name, e.brand, e.qty, e.unitLabel, ...cols.map((c) => (e.nutrients[c] == null ? "" : Math.round(e.nutrients[c] * 10) / 10))].map(esc).join(",")));
  download(`nutrition-diary-${todayKey()}.csv`, rows.join("\n"), "text/csv");
}
