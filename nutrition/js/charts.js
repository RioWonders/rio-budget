// Lightweight SVG charts: columns with a goal line, a weight trend line, a
// segmented bar, and meters. Every chart has hover/focus tooltips and a table
// view, so no value is reachable only by hovering or only by color.

const SVG = "http://www.w3.org/2000/svg";

function s(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  parent?.appendChild(el);
  return el;
}

function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

function ticks(min, max, count = 3) {
  const step = niceStep(max - min, count);
  const start = Math.floor(min / step) * step;
  const out = [];
  for (let v = start; v <= max + step * 0.001; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

function compact(v) {
  if (Math.abs(v) >= 10000) return `${Math.round(v / 1000)}K`;
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

// Rounded data-end (top), square at the baseline.
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  const y0 = y + h;
  return `M${x},${y0}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y0}Z`;
}

function tooltip(host) {
  let tip = host.querySelector(".viz-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "viz-tip";
    tip.setAttribute("role", "status");
    host.appendChild(tip);
  }
  return {
    show(x, y, valueText, labelText, rows) {
      tip.replaceChildren();
      if (rows) {
        for (const r of rows) {
          const row = document.createElement("div");
          row.className = "viz-tip-row";
          const key = document.createElement("span");
          key.className = `viz-key viz-key-${r.kind || "line"}`;
          key.style.setProperty("--c", r.color);
          const v = document.createElement("strong");
          v.textContent = r.value;
          const l = document.createElement("span");
          l.textContent = r.label;
          row.append(key, v, l);
          tip.appendChild(row);
        }
      } else {
        const v = document.createElement("strong");
        v.textContent = valueText;
        tip.appendChild(v);
      }
      const lab = document.createElement("div");
      lab.className = "viz-tip-label";
      lab.textContent = labelText;
      tip.appendChild(lab);
      tip.classList.add("show");
      const hw = host.clientWidth;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(hw - tw, x - tw / 2))}px`;
      tip.style.top = `${Math.max(0, y - tip.offsetHeight - 10)}px`;
    },
    hide() {
      tip.classList.remove("show");
    },
  };
}

/**
 * Column chart (one series) with an optional goal reference line.
 * points: [{ label, value|null, tipLabel }]
 */
export function columnChart(host, { points, goal = null, color = "var(--viz-kcal)", unit = "", fmt = compact, height = 170, goalText = "Goal" }) {
  host.classList.add("viz");
  host.replaceChildren();
  const width = Math.max(260, host.clientWidth || 320);
  // With a goal, the top margin holds its key so the label never covers bars.
  const m = { l: 40, r: 8, t: goal ? 26 : 16, b: 24 };
  const pw = width - m.l - m.r;
  const ph = height - m.t - m.b;
  const values = points.map((p) => p.value).filter((v) => v != null);
  const max = Math.max(1, ...values, goal || 0) * 1.08;
  const yt = ticks(0, max, 3);
  const yMax = Math.max(max, yt[yt.length - 1]);
  const y = (v) => m.t + ph - (v / yMax) * ph;

  const svg = s("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": host.dataset.label || "Chart" }, host);
  for (const t of yt) {
    s("line", { x1: m.l, x2: width - m.r, y1: y(t), y2: y(t), class: "viz-grid" }, svg);
    s("text", { x: m.l - 6, y: y(t) + 4, class: "viz-axis", "text-anchor": "end" }, svg).textContent = compact(t);
  }

  const n = points.length;
  const band = pw / n;
  const barW = Math.max(2, Math.min(24, band * 0.72, band - 2));
  const labelEvery = Math.ceil(n / Math.max(1, Math.floor(pw / 46)));
  const tip = tooltip(host);
  const bars = [];

  points.forEach((p, i) => {
    const cx = m.l + band * i + band / 2;
    if (p.value != null && p.value > 0) {
      const top = y(p.value);
      bars[i] = s("path", { d: barPath(cx - barW / 2, top, barW, m.t + ph - top), fill: color, class: "viz-bar" }, svg);
    }
    // Anchor labels on the most recent point so "today" is always labeled.
    if ((n - 1 - i) % labelEvery === 0) {
      s("text", { x: cx, y: height - 6, class: "viz-axis", "text-anchor": "middle" }, svg).textContent = p.label;
    }
  });

  if (goal) {
    s("line", { x1: m.l, x2: width - m.r, y1: y(goal), y2: y(goal), class: "viz-goal" }, svg);
    const label = s("text", { x: width - m.r, y: 11, class: "viz-goal-label", "text-anchor": "end" }, svg);
    label.textContent = `${goalText} ${fmt(goal)}`;
    let tw = label.textContent.length * 6.5;
    try {
      tw = label.getComputedTextLength() || tw;
    } catch {
      /* not laid out yet: keep the estimate */
    }
    const kx = width - m.r - tw - 6;
    s("line", { x1: kx - 16, x2: kx, y1: 7, y2: 7, class: "viz-goal" }, svg);
  }

  // Hit targets: the whole column band, keyboard-focusable.
  points.forEach((p, i) => {
    const hit = s("rect", { x: m.l + band * i, y: m.t, width: band, height: ph, class: "viz-hit", tabindex: 0, role: "img" }, svg);
    const valueText = p.value == null ? "Not logged" : `${fmt(p.value)}${unit ? " " + unit : ""}`;
    hit.setAttribute("aria-label", `${p.tipLabel || p.label}: ${valueText}`);
    const show = () => {
      bars.forEach((b, j) => b?.classList.toggle("dim", j !== i));
      const top = p.value != null ? y(p.value) : m.t + ph;
      tip.show(m.l + band * i + band / 2, Math.min(top, y(goal || 0)), valueText, p.tipLabel || p.label);
    };
    const hide = () => {
      bars.forEach((b) => b?.classList.remove("dim"));
      tip.hide();
    };
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("blur", hide);
  });
  return svg;
}

/**
 * Weight chart: weigh-in dots plus the smoothed trend line, with a crosshair.
 * points: [{ label, tipLabel, trend, kg|null }]
 */
export function weightChart(host, { points, fmt = (v) => v.toFixed(1), unit = "kg", height = 180 }) {
  host.classList.add("viz");
  host.replaceChildren();
  const legend = document.createElement("div");
  legend.className = "viz-legend";
  legend.innerHTML = '<span><i class="viz-key viz-key-dot" style="--c:var(--viz-weigh)"></i>Weigh-ins</span><span><i class="viz-key viz-key-line" style="--c:var(--viz-trend)"></i>Trend</span>';
  host.appendChild(legend);

  const width = Math.max(260, host.clientWidth || 320);
  const m = { l: 40, r: 10, t: 12, b: 24 };
  const pw = width - m.l - m.r;
  const ph = height - m.t - m.b;
  const vals = points.flatMap((p) => [p.trend, p.kg]).filter((v) => v != null);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 2) {
    lo -= 1;
    hi += 1;
  }
  const yt = ticks(lo, hi, 3).filter((t) => t >= lo - (hi - lo) && t <= hi + (hi - lo));
  lo = Math.min(lo, yt[0]);
  hi = Math.max(hi, yt[yt.length - 1]);
  const n = points.length;
  const x = (i) => m.l + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
  const y = (v) => m.t + ph - ((v - lo) / (hi - lo)) * ph;

  const svg = s("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Weight trend" }, host);
  for (const t of yt) {
    s("line", { x1: m.l, x2: width - m.r, y1: y(t), y2: y(t), class: "viz-grid" }, svg);
    s("text", { x: m.l - 6, y: y(t) + 4, class: "viz-axis", "text-anchor": "end" }, svg).textContent = compact(t);
  }
  const labelEvery = Math.ceil(n / Math.max(1, Math.floor(pw / 46)));
  points.forEach((p, i) => {
    if ((n - 1 - i) % labelEvery === 0) {
      const anchor = i === n - 1 ? "end" : i === 0 ? "start" : "middle";
      s("text", { x: x(i), y: height - 6, class: "viz-axis", "text-anchor": anchor }, svg).textContent = p.label;
    }
  });

  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.trend).toFixed(1)}`).join("");
  s("path", { d, class: "viz-line", stroke: "var(--viz-trend)" }, svg);
  points.forEach((p, i) => {
    if (p.kg != null) s("circle", { cx: x(i), cy: y(p.kg), r: 4, class: "viz-dot", fill: "var(--viz-weigh)" }, svg);
  });

  const cross = s("line", { x1: 0, x2: 0, y1: m.t, y2: m.t + ph, class: "viz-cross" }, svg);
  const tip = tooltip(host);
  const overlay = s("rect", { x: m.l - 6, y: m.t, width: pw + 12, height: ph, class: "viz-hit", tabindex: 0, "aria-label": "Weight trend, use arrow keys to read values" }, svg);
  let idx = n - 1;
  const show = (i) => {
    idx = Math.max(0, Math.min(n - 1, i));
    const p = points[idx];
    cross.setAttribute("x1", x(idx));
    cross.setAttribute("x2", x(idx));
    cross.classList.add("show");
    const rows = [{ color: "var(--viz-trend)", value: `${fmt(p.trend)} ${unit}`, label: "Trend", kind: "line" }];
    if (p.kg != null) rows.push({ color: "var(--viz-weigh)", value: `${fmt(p.kg)} ${unit}`, label: "Weigh-in", kind: "dot" });
    tip.show(x(idx), y(Math.max(p.trend, p.kg ?? -Infinity)) + legend.offsetHeight, null, p.tipLabel || p.label, rows);
  };
  const fromEvent = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * width;
    show(Math.round(((px - m.l) / pw) * (n - 1)));
  };
  overlay.addEventListener("pointermove", fromEvent);
  overlay.addEventListener("pointerdown", fromEvent);
  overlay.addEventListener("focus", () => show(idx));
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") show(idx - 1);
    if (e.key === "ArrowRight") show(idx + 1);
  });
  const hide = () => {
    cross.classList.remove("show");
    tip.hide();
  };
  overlay.addEventListener("pointerleave", hide);
  overlay.addEventListener("blur", hide);
  return svg;
}

/**
 * Tall segmented bar: one whole split into parts, shares printed inside when
 * they fit, legend below. parts: [{ label, value, color, text }]
 */
export function segmentedBar(host, parts, { valueFmt = (p) => `${Math.round(p)}%` } = {}) {
  host.classList.add("viz");
  host.replaceChildren();
  const total = parts.reduce((a, p) => a + (p.value > 0 ? p.value : 0), 0);
  const bar = document.createElement("div");
  bar.className = "viz-seg";
  const tip = tooltip(host);
  if (total > 0) {
    parts.forEach((p) => {
      if (!(p.value > 0)) return;
      const share = (p.value / total) * 100;
      const block = document.createElement("div");
      block.className = "viz-seg-part";
      block.style.flexGrow = String(p.value);
      block.style.background = p.color;
      block.tabIndex = 0;
      block.setAttribute("aria-label", `${p.label}: ${valueFmt(share)}${p.text ? ", " + p.text : ""}`);
      const label = document.createElement("span");
      label.textContent = valueFmt(share);
      block.appendChild(label);
      const show = () => {
        const r = block.getBoundingClientRect();
        const hr = host.getBoundingClientRect();
        tip.show(r.left - hr.left + r.width / 2, r.top - hr.top, valueFmt(share), `${p.label}${p.text ? " · " + p.text : ""}`);
      };
      block.addEventListener("pointerenter", show);
      block.addEventListener("focus", show);
      block.addEventListener("pointerleave", () => tip.hide());
      block.addEventListener("blur", () => tip.hide());
      bar.appendChild(block);
    });
  } else {
    bar.classList.add("empty");
  }
  host.appendChild(bar);
  const legend = document.createElement("div");
  legend.className = "viz-legend";
  parts.forEach((p) => {
    const item = document.createElement("span");
    const key = document.createElement("i");
    key.className = "viz-key viz-key-rect";
    key.style.setProperty("--c", p.color);
    item.append(key, document.createTextNode(p.text ? `${p.label} ${p.text}` : p.label));
    legend.appendChild(item);
  });
  host.appendChild(legend);
  // Hide inline labels that would not fit with padding.
  requestAnimationFrame(() => {
    bar.querySelectorAll(".viz-seg-part").forEach((b) => {
      const span = b.firstChild;
      if (span && span.scrollWidth + 12 > b.clientWidth) span.style.visibility = "hidden";
    });
  });
}

/** Plain HTML table view of a chart's data. rows: array of arrays of strings. */
export function tableView(headers, rows) {
  const t = document.createElement("table");
  t.className = "viz-table";
  const thead = t.createTHead().insertRow();
  headers.forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    thead.appendChild(th);
  });
  const body = t.createTBody();
  rows.forEach((r) => {
    const tr = body.insertRow();
    r.forEach((c) => (tr.insertCell().textContent = c));
  });
  return t;
}
