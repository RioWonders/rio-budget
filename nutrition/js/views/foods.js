// Foods tab: favorites, your own foods, and recently logged foods.

import { h, icon, segmented, emptyState, confirmDialog, toast } from "../ui.js";
import { fmtNutrient } from "../nutrients.js";
import { state, libraryFoods, deleteFood } from "../state.js";
import { mealForNow } from "../dates.js";
import { openFoodSheet, sourceBadge } from "./food.js";
import { openCreateFood } from "./add.js";

let tab = null; // first visit: favorites if there are any, else recent
let query = "";

export async function renderFoods(root) {
  const all = await libraryFoods();
  const lists = {
    favorites: all.filter((f) => f.favorite),
    mine: all.filter((f) => f.custom),
    recent: all.filter((f) => f.lastUsedAt > 0).sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, 100),
  };
  tab ??= lists.favorites.length ? "favorites" : "recent";
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = lists[tab]
    .filter((f) => words.every((w) => `${f.name} ${f.brand || ""}`.toLowerCase().includes(w)))
    .sort((a, b) => (tab === "recent" ? 0 : a.name.localeCompare(b.name)));

  const search = h("input", { type: "search", placeholder: "Filter", value: query, "aria-label": "Filter foods" });
  search.addEventListener("input", () => {
    query = search.value;
    renderFoods(root).then(() => {
      const el = root.querySelector('input[type="search"]');
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  });

  const emptyText = {
    favorites: "Tap the ☆ on any food to keep it here for one-tap logging.",
    mine: "Foods you create, and labels Claude reads for you, live here.",
    recent: "Foods you log will show up here.",
  }[tab];

  root.replaceChildren(
    h("div", { class: "page-head" }, h("h1", { class: "page-title" }, "Foods"), h("button", { class: "btn btn-sm btn-primary", onclick: () => openCreateFood({ meal: mealForNow(), date: state.date }) }, icon("plus"), "New food")),
    segmented(
      [
        { value: "favorites", label: `Favorites (${lists.favorites.length})` },
        { value: "mine", label: `My foods (${lists.mine.length})` },
        { value: "recent", label: "Recent" },
      ],
      tab,
      (v) => {
        tab = v;
        renderFoods(root);
      },
    ),
    h("div", { class: "search-form" }, icon("search"), search),
    shown.length
      ? h(
          "ul",
          { class: "food-list" },
          shown.map((f) =>
            h(
              "li",
              {},
              h(
                "button",
                { class: "food-row", onclick: () => openFoodSheet({ food: f, meal: mealForNow(), date: state.date }) },
                h(
                  "div",
                  { class: "food-row-main" },
                  h("div", { class: "food-row-name" }, f.name),
                  h("div", { class: "food-row-sub" }, sourceBadge(f), f.brand ? ` ${f.brand}` : ""),
                ),
                h("div", { class: "food-row-kcal" }, fmtNutrient("kcal", f.nutrients?.kcal ?? 0), h("span", {}, f.baseUnit === "serving" ? " /serv" : ` /${f.baseAmount}${f.baseUnit}`)),
              ),
              f.custom
                ? h(
                    "div",
                    { class: "row-tools" },
                    h("button", { class: "icon-btn", "aria-label": `Edit ${f.name}`, onclick: () => openCreateFood({ food: f }) }, icon("edit")),
                    h(
                      "button",
                      {
                        class: "icon-btn",
                        "aria-label": `Delete ${f.name}`,
                        onclick: async () => {
                          if (await confirmDialog(`Delete "${f.name}" from your foods? Diary entries that used it are kept.`, { okText: "Delete", danger: true })) {
                            await deleteFood(f.id);
                            toast("Food deleted");
                          }
                        },
                      },
                      icon("trash"),
                    ),
                  )
                : null,
            ),
          ),
        )
      : emptyState(emptyText),
  );
}
