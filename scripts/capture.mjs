// Capture a running web app as flat lists of boxes and text runs (real DOM geometry + computed CSS).
//
//   node capture.mjs <screens.json> <outDir>
//
// Output per screen: <outDir>/<id>.json (consumed by build_penpot.py) and <outDir>/<id>.png (reference).
// Needs `playwright` or `@playwright/test` resolvable from the current directory. CHROMIUM_PATH picks a browser binary.
// Capture demo or synthetic data only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const [cfgPath, outArg] = process.argv.slice(2);
if (!cfgPath || !outArg) {
  console.error("usage: node capture.mjs <screens.json> <outDir>");
  process.exit(2);
}
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const OUT = resolve(outArg);
mkdirSync(OUT, { recursive: true });

const req = createRequire(join(process.cwd(), "noop.js"));
let chromium;
for (const pkg of ["playwright", "@playwright/test", "playwright-core"]) {
  try {
    ({ chromium } = req(pkg));
    break;
  } catch {
    /* try the next one */
  }
}
if (!chromium) {
  console.error("playwright not found from " + process.cwd() + ". Run: npm i -D playwright && npx playwright install chromium");
  process.exit(2);
}

const BASE = (process.env.BASE_URL ?? cfg.baseUrl ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const W = cfg.viewport?.width ?? 1440;
const H = cfg.viewport?.height ?? 900;
const SETTLE = cfg.settleMs ?? 900;

const rx = (s) => (s instanceof RegExp ? s : new RegExp(s, "i"));

/** One declarative step, so configs need no code. */
async function runStep(page, st) {
  const loc = st.selector ? page.locator(st.selector) : null;
  switch (st.action) {
    case "fill":
      return (st.label ? page.getByLabel(rx(st.label)) : loc).fill(st.value ?? "");
    case "select":
      return (st.label ? page.getByLabel(rx(st.label)) : page.locator("select").nth(st.nth ?? 0)).selectOption({ label: st.optionLabel });
    case "check":
      return (st.role ? page.getByRole(st.role, { name: rx(st.name) }) : loc).check();
    case "click":
      return (st.role ? page.getByRole(st.role, { name: rx(st.name) }) : st.text ? page.getByText(rx(st.text)).first() : loc).click();
    case "waitFor":
      return page.waitForSelector(st.selector, { timeout: st.timeoutMs ?? 6000 });
    case "wait":
      return page.waitForTimeout(st.ms ?? 500);
    default:
      throw new Error("unknown step action: " + st.action);
  }
}

async function login(page, user) {
  const l = cfg.login ?? {};
  await page.goto(BASE + (l.path ?? "/login"));
  await page.getByLabel(rx(l.usernameLabel ?? "username")).fill(user.username);
  await page.getByLabel(rx(l.passwordLabel ?? "^password")).fill(user.password);
  await page.getByRole("button", { name: rx(l.submitName ?? "sign in") }).click();
  await page.waitForURL((u) => !u.pathname.startsWith(l.path ?? "/login"));
}

/** Runs in the page: returns every visible box and text run in paint (DOM) order. */
function extract() {
  const num = (v) => parseFloat(v) || 0;
  const rgba = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    const a = p.length > 3 ? p[3] : 1;
    return a === 0 ? null : { r: p[0], g: p[1], b: p[2], a };
  };
  const hex = (c) => (c ? "#" + [c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("").toUpperCase() : null);
  const sx = window.scrollX, sy = window.scrollY;
  const out = [];
  const opacityOf = (el) => {
    let o = 1;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= num(getComputedStyle(e).opacity) || (getComputedStyle(e).opacity === "0" ? 0 : 1);
    return o;
  };
  const label = (el) => {
    const cls = (el.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    const aria = el.getAttribute("aria-label");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (aria ? " [" + aria + "]" : "");
  };
  const textStyle = (cs) => ({
    color: rgba(cs.color), family: cs.fontFamily, size: num(cs.fontSize), weight: cs.fontWeight,
    italic: cs.fontStyle === "italic", lh: cs.lineHeight === "normal" ? 0 : num(cs.lineHeight),
    ls: cs.letterSpacing === "normal" ? 0 : num(cs.letterSpacing), transform: cs.textTransform,
    align: cs.textAlign, deco: cs.textDecorationLine,
  });
  const emitText = (el, s, text, r, cs, name) => {
    if (!text || r.width < 1 || r.height < 1) return;
    const st = textStyle(cs);
    out.push({ k: "text", name, text, x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, o: opacityOf(el),
      ...st, color: st.color && { hex: hex(st.color), a: st.color.a }, mono: /mono|courier|consolas/i.test(cs.fontFamily) });
  };
  const all = document.body.querySelectorAll("*");
  for (const el of all) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "noscript", "option", "br"].includes(tag)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const o = opacityOf(el);
    if (o === 0) continue;
    if (tag === "svg") { out.push({ k: "icon", name: "icon " + (el.getAttribute("aria-label") || label(el.parentElement)), x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, o, color: rgba(cs.color) && hex(rgba(cs.color)) }); continue; }
    const bg = rgba(cs.backgroundColor);
    const bw = ["Top", "Right", "Bottom", "Left"].map((s) => num(cs["border" + s + "Width"]) * (cs["border" + s + "Style"] === "none" ? 0 : 1));
    const bc = ["Top", "Right", "Bottom", "Left"].map((s) => rgba(cs["border" + s + "Color"]));
    const rad = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((c) => Math.min(num(cs["border" + c + "Radius"]), r.height / 2, r.width / 2));
    if (bg || bw.some((x) => x > 0)) {
      out.push({ k: "box", name: label(el), x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, o,
        bg: bg && { hex: hex(bg), a: bg.a }, bw, bc: bc.map((c) => c && { hex: hex(c), a: c.a }), rad });
    }
    if (tag === "dialog" && el.open) {
      out.push({ k: "box", name: "dialog backdrop", x: 0, y: 0, w: innerWidth, h: Math.max(document.documentElement.scrollHeight, innerHeight), o: 1,
        bg: { hex: "#000000", a: 0.45 }, bw: [0, 0, 0, 0], bc: [null, null, null, null], rad: [0, 0, 0, 0] });
    }
    if (tag === "input" && (el.type === "radio" || el.type === "checkbox")) {
      const round = el.type === "radio" ? r.width / 2 : 3;
      const ring = { hex: el.checked ? "#082D55" : "#5A6673", a: 1 };
      out.push({ k: "box", name: el.type + (el.checked ? " checked" : ""), x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, o,
        bg: { hex: "#FFFFFF", a: 1 }, bw: [1.5, 1.5, 1.5, 1.5], bc: [ring, ring, ring, ring], rad: [round, round, round, round] });
      if (el.checked) {
        const d = r.width * 0.5, rr = el.type === "radio" ? d / 2 : 2;
        out.push({ k: "box", name: el.type + " mark", x: r.left + sx + (r.width - d) / 2, y: r.top + sy + (r.height - d) / 2, w: d, h: d, o,
          bg: { hex: "#082D55", a: 1 }, bw: [0, 0, 0, 0], bc: [null, null, null, null], rad: [rr, rr, rr, rr] });
      }
      continue;
    }
    if (tag === "input" || tag === "textarea" || tag === "select") {
      let t = "", isPh = false;
      if (tag === "select") t = el.options[el.selectedIndex]?.text ?? "";
      else if (el.type === "checkbox" || el.type === "radio") t = "";
      else if (el.type === "password") t = "•".repeat(el.value.length);
      else t = el.value || ((isPh = true), el.getAttribute("placeholder") || "");
      if (t) {
        const pl = num(cs.paddingLeft) + num(cs.borderLeftWidth), pt = num(cs.paddingTop) + num(cs.borderTopWidth);
        const fs = num(cs.fontSize), h = (num(cs.lineHeight) || fs * 1.3);
        const rr = { left: r.left + pl, top: r.top + (r.height - h) / 2 + (tag === "textarea" ? pt - (r.height - h) / 2 : 0), width: r.width - pl - num(cs.paddingRight) - num(cs.borderRightWidth), height: h };
        emitText(el, null, t, rr, cs, "value " + label(el));
        if (isPh) out[out.length - 1].color = { hex: "#6B7480", a: 1 };
      }
      continue;
    }
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      const rg = document.createRange();
      rg.selectNodeContents(n);
      const rects = [...rg.getClientRects()].filter((q) => q.width > 0);
      if (!rects.length) continue;
      const u = { left: Math.min(...rects.map((q) => q.left)), top: Math.min(...rects.map((q) => q.top)), right: Math.max(...rects.map((q) => q.right)), bottom: Math.max(...rects.map((q) => q.bottom)) };
      let t = n.nodeValue.replace(/\s+/g, " ").trim();
      if (/^pre/.test(cs.whiteSpace)) t = n.nodeValue.replace(/\n$/, "");
      emitText(el, null, t, { left: u.left, top: u.top, width: u.right - u.left, height: u.bottom - u.top }, cs, "text " + t.slice(0, 32));
    }
  }
  return { height: Math.max(document.documentElement.scrollHeight, innerHeight), items: out };
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
try {
  for (const shot of cfg.screens) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: cfg.locale, timezoneId: cfg.timezoneId });
    const page = await ctx.newPage();
    try {
      if (shot.user) await login(page, shot.user);
      await page.goto(BASE + shot.path);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(SETTLE);
      for (const st of shot.steps ?? []) {
        try {
          await runStep(page, st);
        } catch (e) {
          failed++;
          console.log(`  step failed in ${shot.id}: ${st.action} ->`, String(e).split("\n")[0]);
        }
      }
      await page.waitForTimeout(shot.steps?.length ? 300 : 0);
      const data = await page.evaluate(extract);
      const { steps: _s, user: _u, ...meta } = shot; // never write credentials into the capture
      writeFileSync(join(OUT, shot.id + ".json"), JSON.stringify({ ...meta, width: W, ...data }));
      await page.screenshot({ path: join(OUT, shot.id + ".png"), fullPage: true });
      console.log(shot.id, data.height + "px", data.items.length, "items");
    } catch (e) {
      failed++;
      console.log(`screen failed: ${shot.id}:`, String(e).split("\n")[0]);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (failed) console.log(`\n${failed} step/screen failure(s): check the log above and the PNGs before building.`);
