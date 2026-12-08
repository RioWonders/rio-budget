// DOM helpers. All user and API-provided text goes through textContent; the
// only innerHTML is for the static icon strings defined in this file.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function icon(name, cls = "") {
  const span = document.createElement("span");
  span.className = `icon ${cls}`;
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = ICONS[name] || "";
  return span;
}

const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  minus: P('<path d="M5 12h14"/>'),
  back: P('<path d="M15 18l-6-6 6-6"/>'),
  next: P('<path d="M9 18l6-6-6-6"/>'),
  close: P('<path d="M18 6L6 18M6 6l12 12"/>'),
  search: P('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  barcode: P('<path d="M4 6v12M7 6v12M11 6v12M14 6v12M18 6v12M20 6v12"/>'),
  camera: P('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  sparkle: P('<path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  text: P('<path d="M4 6h16M4 12h16M4 18h10"/>'),
  bolt: P('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
  edit: P('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  trash: P('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  star: P('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'),
  drop: P('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>'),
  diary: P('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>'),
  chart: P('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  apple: P('<path d="M12 7c-2-2-7-1.5-7 4.5S8.5 21 12 19c3.5 2 7-1.5 7-7.5S14 5 12 7z"/><path d="M12 7c0-2 1-3.5 3-4"/>'),
  gear: P('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  copy: P('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
  scale: P('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9a5 5 0 0 1 8 0l-3 3"/>'),
  flash: P('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
  image: P('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  warn: P('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>'),
  check: P('<path d="M5 12l5 5 9-10"/>'),
  download: P('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  upload: P('<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>'),
  info: P('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
  bookmark: P('<path d="M6 3h12v18l-6-4-6 4z"/>'),
};

// Native replaceChildren/append print "null" for null; these skip empties.
const real = (nodes) => nodes.flat().filter((n) => n != null && n !== false && n !== "");
export function fill(el, ...nodes) {
  el.replaceChildren(...real(nodes));
  return el;
}
export function add(el, ...nodes) {
  el.append(...real(nodes));
  return el;
}

// ---- Bottom sheets (modal stack) ----

const stack = [];

export function openSheet({ title, content, actions, full = false, onClose, className = "" }) {
  const backdrop = h("div", { class: "sheet-backdrop" });
  const closeBtn = h("button", { class: "icon-btn", "aria-label": "Close", onclick: () => close() }, icon("close"));
  const body = h("div", { class: "sheet-body" });
  const header = h("div", { class: "sheet-header" }, h("h2", { class: "sheet-title" }, title || ""), closeBtn);
  const footer = h("div", { class: "sheet-footer" });
  const sheet = h(
    "div",
    { class: `sheet ${full ? "sheet-full" : ""} ${className}`, role: "dialog", "aria-modal": "true", "aria-label": typeof title === "string" ? title : "Dialog" },
    header,
    body,
    footer,
  );
  const wrap = h("div", { class: "sheet-wrap" }, backdrop, sheet);
  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    wrap.classList.remove("open");
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    setTimeout(() => wrap.remove(), 220);
    document.body.classList.toggle("sheet-open", stack.length > 0);
    onClose?.(result);
  }
  const api = {
    el: sheet,
    body,
    footer,
    close,
    setTitle(t) {
      header.querySelector(".sheet-title").textContent = t;
    },
    setContent(...nodes) {
      body.replaceChildren(...nodes.flat().filter(Boolean));
    },
    setActions(...nodes) {
      footer.replaceChildren(...nodes.flat().filter(Boolean));
      footer.hidden = !footer.childElementCount;
    },
  };
  backdrop.addEventListener("click", () => close());
  api.setContent(content);
  api.setActions(actions || []);
  document.body.appendChild(wrap);
  stack.push(api);
  document.body.classList.add("sheet-open");
  requestAnimationFrame(() => wrap.classList.add("open"));
  return api;
}

export function closeAllSheets() {
  [...stack].reverse().forEach((s) => s.close());
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && stack.length) stack[stack.length - 1].close();
});

export function confirmDialog(message, { okText = "OK", danger = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    const sheet = openSheet({
      title: "Are you sure?",
      content: h("p", { class: "muted" }, message),
      onClose: () => resolve(result),
    });
    sheet.setActions(
      h("button", { class: "btn btn-ghost", onclick: () => sheet.close() }, "Cancel"),
      h("button", { class: `btn ${danger ? "btn-danger" : "btn-primary"}`, onclick: () => ((result = true), sheet.close()) }, okText),
    );
  });
}

let toastTimer;
export function toast(message, { action, actionText, ms = 3500 } = {}) {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", role: "status", "aria-live": "polite" });
    document.body.appendChild(el);
  }
  el.replaceChildren(h("span", {}, message));
  if (action) {
    el.appendChild(
      h("button", { class: "toast-action", onclick: () => (action(), el.classList.remove("show")) }, actionText || "Undo"),
    );
  }
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

export function field(label, input, hint) {
  return h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint ? h("span", { class: "field-hint" }, hint) : null);
}

export function numberInput(props = {}) {
  return h("input", { type: "number", inputmode: "decimal", step: "any", min: "0", ...props });
}

export function segmented(options, value, onChange, { name = "seg" } = {}) {
  const wrap = h("div", { class: "segmented", role: "radiogroup" });
  const pick = (v, focus) => {
    render(v);
    if (focus) wrap.querySelector('[aria-checked="true"]')?.focus();
    onChange(v);
  };
  const render = (v) => {
    wrap.replaceChildren(
      ...options.map((o, i) =>
        h(
          "button",
          {
            type: "button",
            role: "radio",
            "aria-checked": String(o.value === v),
            // Exactly one tab stop: the selected option, or the first if none is.
            tabindex: o.value === v || (i === 0 && !options.some((x) => x.value === v)) ? "0" : "-1",
            class: o.value === v ? "on" : "",
            name,
            onclick: () => pick(o.value),
            // Radio-group keyboard pattern: arrows move the selection.
            onkeydown: (e) => {
              const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
              if (!step) return;
              e.preventDefault();
              pick(options[(i + step + options.length) % options.length].value, true);
            },
          },
          o.label,
        ),
      ),
    );
  };
  render(value);
  return wrap;
}

export function spinner(text = "Loading…") {
  return h("div", { class: "loading" }, h("span", { class: "spin", "aria-hidden": "true" }), h("span", {}, text));
}

export function emptyState(text, ...extra) {
  return h("div", { class: "empty" }, h("p", {}, text), ...extra);
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}
