// App shell: tab routing, re-rendering on data changes, first-run setup and
// offline support.

import { h, icon, toast, closeAllSheets } from "./ui.js";
import { state, loadSettings, onChange } from "./state.js";
import { requestPersistence } from "./db.js";
import { todayKey, mealForNow } from "./dates.js";
import { renderDiary } from "./views/diary.js";
import { renderTrends } from "./views/trends.js";
import { renderFoods } from "./views/foods.js";
import { renderSettings, openOnboarding } from "./views/settings.js";
import { openAddSheet } from "./views/add.js";

const TABS = [
  { key: "diary", label: "Diary", icon: "diary", render: renderDiary },
  { key: "trends", label: "Trends", icon: "chart", render: renderTrends },
  { key: "foods", label: "Foods", icon: "apple", render: renderFoods },
  { key: "settings", label: "Settings", icon: "gear", render: renderSettings },
];

const main = document.getElementById("main");
const nav = document.getElementById("tabbar");

function currentTab() {
  const key = location.hash.replace("#", "") || "diary";
  return TABS.find((t) => t.key === key) || TABS[0];
}

let renderSeq = 0;
async function render() {
  const tab = currentTab();
  state.tab = tab.key;
  const seq = ++renderSeq;
  const view = h("div", { class: `view view-${tab.key}` });
  try {
    await tab.render(view);
  } catch (e) {
    console.error(e);
    view.replaceChildren(h("div", { class: "card" }, h("p", { class: "error" }, "Something went wrong showing this page."), h("pre", { class: "small" }, String(e?.message || e))));
  }
  if (seq !== renderSeq) return; // a newer render started meanwhile
  const scroll = main.dataset.tab === tab.key ? window.scrollY : 0;
  main.replaceChildren(view);
  main.dataset.tab = tab.key;
  window.scrollTo(0, scroll);
  nav.querySelectorAll("a").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === tab.key ? "page" : "false"));
}

function buildNav() {
  const items = TABS.map((t) => h("a", { href: `#${t.key}`, dataset: { tab: t.key } }, icon(t.icon), h("span", {}, t.label)));
  const fab = h("button", { class: "fab", "aria-label": "Add food", onclick: () => openAddSheet({ meal: mealForNow(), date: state.tab === "diary" ? state.date : todayKey() }) }, icon("plus"));
  nav.replaceChildren(items[0], items[1], fab, items[2], items[3]);
}

// If the app stays open past midnight, move "today" along with the clock.
let lastToday = todayKey();
function checkDayRollover() {
  const t = todayKey();
  if (t !== lastToday) {
    if (state.date === lastToday) state.date = t;
    lastToday = t;
    render();
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  try {
    const reg = await navigator.serviceWorker.register("./sw.js");
    const prompt = (worker) =>
      toast("A new version is ready", { action: () => worker.postMessage("skipWaiting"), actionText: "Update", ms: 15000 });
    if (reg.waiting && navigator.serviceWorker.controller) prompt(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      nw?.addEventListener("statechange", () => {
        if (nw.state === "installed" && navigator.serviceWorker.controller) prompt(nw);
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  } catch (e) {
    console.warn("Service worker registration failed", e);
  }
}

async function start() {
  await loadSettings();
  buildNav();
  window.addEventListener("hashchange", () => {
    closeAllSheets();
    render();
  });
  window.addEventListener("rio:render", render);
  // Coalesce bursts of changes (e.g. logging several AI items) into one render.
  let pending = false;
  onChange(() => {
    if (pending) return;
    pending = true;
    setTimeout(() => ((pending = false), render()), 0);
  });
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && checkDayRollover());
  setInterval(checkDayRollover, 60000);
  await render();
  document.body.classList.add("ready");
  if (!state.settings.onboarded) openOnboarding();
  requestPersistence();
  registerServiceWorker();
}

start().catch((e) => {
  console.error(e);
  main.replaceChildren(h("div", { class: "card" }, h("p", { class: "error" }, "The app couldn't start."), h("p", { class: "small" }, String(e?.message || e)), h("p", { class: "muted small" }, "If you're in a private/incognito window, local storage may be blocked.")));
});
