/*
 * The Rutz modules' settings hub: one button in the Rutz toolbar group that lists the settings windows of every Rutz
 * module that is on, so a GM need not go through Configure Settings. It shows exactly the buttons those modules put in
 * Foundry's settings list (game.settings.registerMenu) and opens the same windows.
 * The same file is in every Rutz module (byte-identical), so it has no lang file and no style sheet of its own: its CSS is below.
 * Its look: when a module with window looks is on (rutz-looks.mjs lists them in globalThis.__rutzLooks), the hub wears the look
 * those modules show this user (the table's, or this computer's own) in their tone, on the window class of one that shows it
 * (.rcc-app, .rpd-app, …): the frame and tokens come from that module's sheet. With none on, a small minimal of its own (system
 * fonts, light or dark as Foundry). The header's palette button is the look menu for every Rutz window at once (with none on: a
 * preview of that minimal). The window is resized by its bottom-right grip (size kept in this browser); the list scrolls.
 * Its header is two rows, as the looks modules' windows: a bar with the buttons, then the title. Under the look row, a row for the chat
 * cards' own look (rutz-looks.mjs keeps it: one value in this browser for every Rutz module with cards) — so a player has the hub too.
 */
const TOOL = "rutzSettings";
const WINDOW = "rutz-settings-hub";
const UPDATES = "https://www.patreon.com/Rutz179";
const SIZE_KEY = "rutz-settings-hub.size";
/** Window size: the default width; the smallest; the widest; the gap kept to the screen's edges; a new window's height cap (share of the screen). */
export const SIZE = { width: 460, minW: 300, minH: 220, maxW: 960, edge: 8, auto: 0.82 };

const MINE = "uiTheme";
const WORLD = "uiThemeWorld";
const TONE_MINE = "uiTone";
const TONE_WORLD = "uiToneWorld";
const TONES = ["auto", "light", "dark"];

const TEXT = {
  title: ["Rutz module settings", "Rutz 모듈 설정"],
  none: ["No settings to show.", "보여 줄 설정이 없습니다."],
  updates: ["Check for updates", "최신 업데이트 확인"],
  count: ["{n} modules", "모듈 {n}개"],
  lookIs: ["Look", "모양"],
  fromTable: ["the table's", "테이블 기본"],
  fromMine: ["this computer's", "내 화면"],
  same: ["the same in {n} modules", "모양 있는 모듈 {n}개 공통"],
  some: ["in {n} of {all} modules", "모양 있는 모듈 {all}개 중 {n}개"],
  change: ["Change", "바꾸기"],
  hasLook: ["Has window looks", "창 모양 있음"],
  own: ["No module with window looks is on: the hub keeps a plain minimal.", "창 모양이 있는 모듈이 꺼져 있어 기본 미니멀로 보입니다."],
  preview: ["Preview", "미리 보기"],
  lookTip: ["Window look (every Rutz window)", "창 모양 (모든 Rutz 창)"],
  ownTip: ["Look: plain minimal (preview)", "모양: 기본 미니멀 (미리 보기)"],
  menuHead: ["Window look · all {n} Rutz modules", "창 모양 · Rutz 모듈 {n}개 모두"],
  ownPeek: ["Plain minimal: light or dark as Foundry (now {tone}).", "기본 미니멀: Foundry 밝기를 따름 (지금 {tone})."],
  ownHint: ["Turn on a Rutz module with window looks to pick a look.", "모양을 고르려면 창 모양이 있는 Rutz 모듈을 켜세요."],
  grip: ["Drag to resize · double-click: default size", "끌어서 크기 조절 · 두 번 누르면 처음 크기"],
  table: ["Make it the table default", "테이블 기본으로"],
  tone: ["Light / dark", "밝기"],
  toneTable: ["Light / dark (table)", "밝기 (테이블)"],
  gm: ["GM's", "GM 설정"],
  auto: ["Auto", "자동"],
  light: ["Light", "밝게"],
  dark: ["Dark", "어둡게"],
  nowlight: ["now light", "지금 밝게"],
  nowdark: ["now dark", "지금 어둡게"],
  isLight: ["light", "밝음"],
  isDark: ["dark", "어두움"],
  darkOnly: ["{look}: dark only", "{look}: 어둡게만"],
  cards: ["Chat cards", "채팅 카드"],
  cardsHint: ["your screen, every Rutz card", "내 화면, 모든 Rutz 카드"],
  cardsSame: ["Same as windows", "창과 같게"]
};
const tx = (key, data = {}) => TEXT[key][game.i18n?.lang === "ko" ? 1 : 0].replace(/\{(\w+)\}/g, (_, k) => data[k] ?? "");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const loc = v => (typeof v === "string" && v ? game.i18n.localize(v) : "");
const toneWord = tone => tx(tone === "light" ? "isLight" : "isDark");
/** A module's name in the hub: its title without the "Rutz's " every one starts with. */
const short = title => String(title ?? "").replace(/^Rutz['’]s\s+/i, "") || String(title ?? "");

/** Is this an active package of Rutz's? Told by its authors, so a new module needs no list here. */
function isRutz(id) {
  const mod = game.modules?.get?.(id);
  return !!mod?.active && [...(mod.authors ?? [])].some(a => /rutz/i.test(String(a?.name ?? "")));
}

/** What the hub lists: [{ id, title, menus: [{ key, name, hint, icon }] }], one entry per module, by title. */
export function hubEntries({ menus = game.settings?.menus, gm = !!game.user?.isGM } = {}) {
  const by = new Map();
  for (const [key, menu] of menus?.entries?.() ?? []) {
    const id = menu?.namespace ?? String(key).split(".")[0];
    if (!menu?.type || (menu.restricted && !gm) || !isRutz(id)) continue;
    if (!by.has(id)) by.set(id, { id, title: String(game.modules.get(id).title ?? id), menus: [] });
    by.get(id).menus.push({ key, name: loc(menu.name) || loc(menu.label), hint: loc(menu.hint), icon: menu.icon || "fa-solid fa-sliders" });
  }
  return [...by.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** The "check for updates" link, for the hub and for a module's own GM window or help. */
export function updatesLink() {
  return `<a class="rutz-updates" href="${UPDATES}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> ${esc(tx("updates"))}</a>`;
}

/* ---------------- which look (the modules' own settings, read as rutz-looks.mjs reads them) ---------------- */

/** rutz-looks.mjs's registry when a module with looks is on, else null. */
const looksReg = () => { const r = globalThis.__rutzLooks; return r?.mods instanceof Map && r.mods.size ? r : null; };
/** Each looks module's window class (its sheet paints the frame and tokens under it); a module may name its own (`root`). */
const ROOTS = [[/^rutz-camp-cooking/, "rcc-app"], [/^rutz-pf2e-days/, "rpd-app"], [/^rutz-crit-cutin/, "rcs-app"], [/^rutz-pf2e-gacha/, "rpg-app"]];
const rootOf = m => (typeof m?.root === "string" && /^[a-z][\w-]*$/i.test(m.root) ? m.root : ROOTS.find(([re]) => re.test(String(m?.id ?? "")))?.[1] ?? null);

const sget = (id, key, dflt = null) => { try { return game.settings.get(id, key); } catch (_) { return dflt; } };
const sconf = (id, key) => game.settings?.settings?.get?.(`${id}.${key}`) ?? null;
const offers = (id, key, v) => v in (sconf(id, key)?.choices ?? {});
/** A value the setting offers now (one it no longer has reads as its default), as rutz-looks.mjs does. */
function sval(id, key, dflt = null) {
  const v = sget(id, key, dflt), c = sconf(id, key), ch = c?.choices;
  if (!ch || v === null || v === undefined || v in ch) return v;
  return c.default in ch ? c.default : (Object.keys(ch)[0] ?? v);
}
/** The look a module shows this user: their own choice, else the table's. */
const shownLook = id => { const v = sval(id, MINE, "gm"); return v === "gm" ? sval(id, WORLD) : v; };
const lookLabel = (id, v) => { const l = sconf(id, WORLD)?.choices?.[v] ?? sconf(id, MINE)?.choices?.[v]; return l ? loc(l) : String(v ?? ""); };

/** Foundry's colour scheme for applications ("" = the browser's), then the OS's: light or dark. */
export function systemTone() {
  let f = "";
  try { f = game.settings.get("core", "uiConfig")?.colorScheme?.applications ?? ""; } catch (_) { f = ""; }
  if (f === "light" || f === "dark") return f;
  try { return globalThis.matchMedia?.("(prefers-color-scheme: light)")?.matches ? "light" : "dark"; } catch (_) { return "dark"; }
}
const toneChoice = id => { const m = sget(id, TONE_MINE, "gm"); if (TONES.includes(m)) return m; const w = sget(id, TONE_WORLD, "auto"); return TONES.includes(w) ? w : "auto"; };
const toneNow = id => { const c = toneChoice(id); return c === "auto" ? systemTone() : c; };
const toned = (m, lk) => !Array.isArray(m?.toned) || m.toned.includes(lk);

/**
 * What the hub wears. No looks module (or none whose window class is known): { own: true, tone } — its own minimal, in Foundry's
 * light or dark. Else { own: false, look, tone, root, from, mine, name, n, all }: the look most looks modules show this user, the
 * tone `from` (a module showing it) gives it, `from`'s window class; mine = this computer's own choice; n of all modules show it.
 */
export function hubLook() {
  const reg = looksReg();
  const mods = reg ? [...reg.mods.values()] : [];
  const shown = new Map(mods.map(m => [m.id, shownLook(m.id)]));
  const count = lk => mods.filter(m => shown.get(m.id) === lk).length;
  const rooted = mods.filter(m => rootOf(m) && typeof shown.get(m.id) === "string");
  if (!rooted.length) return { own: true, tone: systemTone() };
  const best = rooted.reduce((a, m) => (count(shown.get(m.id)) > count(shown.get(a.id)) ? m : a), rooted[0]);
  const look = shown.get(best.id);
  return { own: false, look, tone: toned(best, look) ? toneNow(best.id) : "dark", root: rootOf(best), from: best.id,
    mine: sval(best.id, MINE, "gm") !== "gm", name: lookLabel(best.id, look), n: count(look), all: mods.length };
}

/* ---------------- the window's inside ---------------- */

/**
 * The chat cards' own look, for this user (rutz-looks.mjs keeps it: this browser, every Rutz module with cards): "same as windows" or a look
 * some card module offers, with its light / dark where that look has both. "" when no module with cards (and this choice) is on.
 */
export function cardRow() {
  const reg = looksReg();
  if (!reg?.cards?.size || typeof reg.cardChoice !== "function" || typeof reg.setCardChoice !== "function") return "";
  const cur = reg.cardChoice(), ids = [...reg.cards.keys()].filter(id => reg.mods.has(id)), looks = new Map();
  for (const id of ids) for (const [k, label] of Object.entries(sconf(id, WORLD)?.choices ?? {})) if (!looks.has(k)) looks.set(k, loc(label) || k);
  const opts = [["", tx("cardsSame")], ...looks].map(([k, l]) => `<option value="${esc(k)}"${k === cur.look ? " selected" : ""}>${esc(l)}</option>`).join("");
  const two = !!cur.look && ids.some(id => offers(id, WORLD, cur.look) && toned(reg.mods.get(id), cur.look));
  const tones = two ? `<select data-rh="cardtone" aria-label="${esc(tx("tone"))}">${TONES.map(v => `<option value="${v}"${v === cur.tone ? " selected" : ""}>${esc(tx(v))}</option>`).join("")}</select>` : "";
  return `<div class="rh-look rh-cards"><i class="rh-ci fa-solid fa-comment-dots"></i><label class="rh-lt" for="rh-cards-look"><b>${esc(tx("cards"))}</b> · ${esc(tx("cardsHint"))}</label><span class="rh-cs"><select id="rh-cards-look" data-rh="cards">${opts}</select>${tones}</span></div>`;
}

/** The window's content: its style, the one scroll area (the look row, the cards' row, a section per module), the foot (count, updates link). */
export function hubHtml(entries = hubEntries(), state = hubLook()) {
  const reg = looksReg();
  const lookRow = state.own
    ? `<div class="rh-look"><span class="rh-sw"></span><span class="rh-lt">${esc(tx("own"))}</span><button type="button" class="rh-sm" data-rh="look" aria-haspopup="dialog"><i class="fa-solid fa-eye"></i><span>${esc(tx("preview"))}</span></button></div>`
    : `<div class="rh-look"><span class="rh-sw"></span><span class="rh-lt">${esc(tx("lookIs"))} <b>${esc(state.name)} · ${esc(toneWord(state.tone))}</b> — ${esc(tx(state.mine ? "fromMine" : "fromTable"))} · ${esc(state.n === state.all ? tx("same", { n: state.all }) : tx("some", { n: state.n, all: state.all }))}</span><button type="button" class="rh-sm" data-rh="look" aria-haspopup="menu"><i class="fa-solid fa-palette"></i><span>${esc(tx("change"))}</span></button></div>`;
  const body = entries.length
    ? entries.map(e => `<section class="rh-mod" data-module="${esc(e.id)}"><h4 class="rh-h"><span class="rh-name">${esc(short(e.title))}</span>${!state.own && reg?.mods?.has?.(e.id) ? `<i class="rh-lk fa-solid fa-palette" data-tooltip="${esc(tx("hasLook"))}"></i>` : ""}<span class="rh-n">${e.menus.length}</span></h4><div class="rh-btns">${e.menus.map(m =>
      `<button type="button" class="rh-b" data-menu="${esc(m.key)}"${m.hint ? ` data-tooltip="${esc(m.hint)}"` : ""}><i class="${esc(m.icon)}"></i><span>${esc(m.name)}</span></button>`).join("")}</div></section>`).join("")
    : `<p class="hint rh-none">${esc(tx("none"))}</p>`;
  return `${hubStyle()}<div class="rutz-hub">${lookRow}${state.own ? "" : cardRow()}${body}</div><footer class="rh-foot"><span>${esc(tx("count", { n: entries.length }))}</span>${updatesLink()}</footer>`;
}

/** Open the window behind a button of Foundry's settings list, as Foundry does. */
export function openMenu(key) {
  const menu = game.settings?.menus?.get?.(key);
  if (!menu?.type || (menu.restricted && !game.user?.isGM)) return null;
  try {
    const app = new menu.type();
    app.render(true);
    return app;
  } catch (err) {
    console.error(`Rutz settings hub | ${key}`, err);
    return null;
  }
}

/* ---------------- size: kept in this browser, always inside the screen ---------------- */

const viewport = () => [globalThis.document?.documentElement?.clientWidth || globalThis.innerWidth || 1280, globalThis.document?.documentElement?.clientHeight || globalThis.innerHeight || 800];
/** A size inside the limits and the screen (a number is clamped; "auto" stays). */
export function clampSize({ width, height } = {}, [vw, vh] = viewport()) {
  const out = {};
  if (Number.isFinite(Number(width)) && width !== null && width !== "auto") out.width = Math.round(Math.min(Math.max(Number(width), SIZE.minW), Math.min(SIZE.maxW, vw - 2 * SIZE.edge)));
  if (Number.isFinite(Number(height)) && height !== null && height !== "auto") out.height = Math.round(Math.min(Math.max(Number(height), SIZE.minH), vh - 2 * SIZE.edge));
  return out;
}
const store = () => { try { return globalThis.localStorage ?? null; } catch (_) { return null; } };
/** The size kept for this browser ({ width, height }, clamped to the screen), or null. */
export function savedSize(vp = viewport()) {
  try {
    const v = JSON.parse(store()?.getItem(SIZE_KEY) ?? "null");
    if (!(Number(v?.width) > 0 && Number(v?.height) > 0)) return null;
    return clampSize(v, vp);
  } catch (_) { return null; }
}
/** Keep a size for this browser (null forgets it). */
export function saveSize(size) {
  try {
    if (!size) return store()?.removeItem(SIZE_KEY);
    const w = Math.round(Number(size.width)), h = Math.round(Number(size.height));
    if (w > 0 && h > 0) store()?.setItem(SIZE_KEY, JSON.stringify({ width: w, height: h }));
  } catch (_) { /* not kept */ }
}

/* ---------------- the frame: the look on it, its title, its palette button ---------------- */

/** About how wide a title's letter is in each look, spacing and box included: [Latin, Hangul / CJK] px (as the modules' theme.mjs). */
const LETTER = { flyer: [27, 27], genko: [30, 30], deep: [13.5, 21], ledger: [14, 20], minimal: [10, 18], "minimal-dark": [12.5, 19] };
const WIDE = /[ᄀ-ᇿ㄰-㆏가-힯⺀-鿿]/;
/** A title's name in letter boxes, word by word (class w): a long title wraps between words in the header's title row. */
const nameGlyphs = s => { let i = 0; return String(s ?? "").split(" ").map((w, k) => (k ? `<span class="g sp" style="--i:${i++}"></span>` : "") + (w ? `<span class="w">${[...w].map(ch => `<span class="g" style="--i:${i++}">${esc(ch)}</span>`).join("")}</span>` : "")).join(""); };

/** The title in the look's pieces, as the modules' windows: the name in its boxes, the rest as the tail (the first word only when the name is too wide). */
function fitTitle(app, state) {
  const el = app?.element, h = el?.querySelector?.(".window-header .window-title");
  if (!h) return;
  const title = String(app.title ?? tx("title"));
  if (state.own) {
    if (h.dataset.ruKey !== "own" || h.querySelector(".ru-name")) { h.dataset.ruKey = "own"; h.textContent = title; }
    return;
  }
  const width = el.offsetWidth || Number(app.position?.width) || SIZE.width;
  const px = LETTER[`${state.look}-${state.tone}`] ?? LETTER[state.look] ?? LETTER.minimal, wide = s => [...s].reduce((n, ch) => n + (WIDE.test(ch) ? px[1] : px[0]), 0);
  let name = title, rest = "";
  const sp = name.indexOf(" ");
  if (wide(name) > 2 * Math.max(120, width - 40) && sp > 0) [name, rest] = [name.slice(0, sp), name.slice(sp + 1)];   // (the title has a row of its own and wraps)
  const key = `${state.look}|${state.tone}|${name}|${rest}`;
  // (Foundry may write the plain title back when it redraws the frame: dressed means the pieces are still there)
  if (h.dataset.ruKey === key && h.querySelector(".ru-name")) return;
  h.dataset.ruKey = key;
  h.innerHTML = `<span class="ru-name">${nameGlyphs(name)}</span>${rest ? `<span class="ru-tail">${esc(rest)}</span>` : ""}`;
}

/** Put the look (or the hub's own minimal) on the frame: the borrowed window class, data-ru / data-ru-tone, the title, the palette button. */
function wearHub(app, state) {
  const el = app?.element;
  if (!el?.classList) return;
  const root = state.own ? null : state.root;
  if (app._rhRoot && app._rhRoot !== root) el.classList.remove(app._rhRoot);
  if (root) el.classList.add(root);
  app._rhRoot = root;
  el.classList.add("rutz-hub-app");
  el.classList.toggle("ru-own", !!state.own);
  if (state.own) delete el.dataset.ru; else el.dataset.ru = state.look;
  el.dataset.ruTone = state.tone;
  fitTitle(app, state);
  const head = el.querySelector(".window-header");
  let b = head?.querySelector(".rh-lookbtn");
  if (head && !b) {
    b = document.createElement("button");
    b.type = "button";
    b.className = "header-control rh-lookbtn";
    b.innerHTML = `<i class="fa-solid fa-palette" inert></i>`;
    b.setAttribute("aria-haspopup", "true");
    b.setAttribute("aria-expanded", "false");
    for (const ev of ["pointerdown", "mousedown", "dblclick"]) b.addEventListener(ev, e => e.stopPropagation());   // not a drag or a minimize of the window
    b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); toggleLook(b, app); });
    head.insertBefore(b, head.querySelector(".header-control"));
  }
  if (b) { b.dataset.tooltip = tx(state.own ? "ownTip" : "lookTip"); b.setAttribute("aria-label", b.dataset.tooltip); }
  const grip = el.querySelector(".window-resize-handle");
  if (grip) grip.dataset.tooltip = tx("grip");
}

/* ---------------- the palette button: the look menu (every Rutz window), or a preview of the hub's own minimal ---------------- */

let POP = null;
/** The open look menu or preview (for tests), and the sample beside the menu. */
export const hubPop = () => POP?.el ?? null;
export const hubPeek = () => POP?.peek?.el ?? null;

export function closeLook(focus = false) {
  const p = POP;
  if (!p) return;
  POP = null;
  p.peek?.hide();
  document.removeEventListener("pointerdown", p.out, true);
  globalThis.removeEventListener?.("keydown", p.key, true);
  globalThis.removeEventListener?.("resize", p.size);
  try { if (p.el.matches?.(":popover-open")) p.el.hidePopover(); } catch (_) { /* gone */ }
  p.el.remove();
  p.btn?.setAttribute?.("aria-expanded", "false");
  if (focus && p.btn?.isConnected) p.btn.focus?.();
}

/** A box over every window (the top layer where the browser has it), not clipped. */
function floating(cls) {
  const el = document.createElement("div");
  el.className = cls;
  const pop = typeof el.showPopover === "function";
  if (pop) el.popover = "manual";
  document.body.append(el);
  if (pop) { try { el.showPopover(); } catch (_) { /* drawn without it: z-index */ } }
  return el;
}
/** Under the button, its right edge on the button's (over it when there is no room below), inside the screen. */
function placeAt(el, btn) {
  const r = btn.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, [vw, vh] = viewport();
  const left = Math.max(4, Math.min(r.right - w, vw - w - 4));
  let top = r.bottom + 4;
  if (top + h > vh - 4) top = Math.max(4, r.top - h - 4);
  el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`;
}

/** Open (or close) the look menu or the preview under a palette button of the hub. */
export function toggleLook(btn, app) {
  if (POP?.btn === btn) return closeLook(true);
  closeLook();
  const state = hubLook();
  const el = floating(state.own ? "rh-peek" : "ru-lookmenu");
  const P = { el, btn, app, peek: null };
  P.out = ev => { if (!el.contains(ev.target) && !btn.contains(ev.target)) closeLook(); };
  P.key = ev => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); closeLook(true); return; }
    if (state.own || (ev.key !== "ArrowDown" && ev.key !== "ArrowUp")) return;
    const all = [...el.querySelectorAll("button:not(:disabled)")], i = all.indexOf(document.activeElement);
    ev.preventDefault();
    all[(i + (ev.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  };
  P.size = () => closeLook();
  POP = P;
  document.addEventListener("pointerdown", P.out, true);
  globalThis.addEventListener?.("keydown", P.key, true);
  globalThis.addEventListener?.("resize", P.size);
  btn.setAttribute("aria-expanded", "true");
  if (state.own) {
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", tx("preview"));
    el.innerHTML = ownPreview(state);
    placeAt(el, btn);
    return el;
  }
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", tx("lookTip"));
  el.innerHTML = menuHtml(state);
  placeAt(el, btn);
  P.peek = menuPeek(el);
  const row = t => t?.closest?.(".ru-lm-row[data-look]") ?? null;
  el.addEventListener("pointerover", ev => { const r = row(ev.target); if (r) P.peek.show(r); });
  el.addEventListener("focusin", ev => { const r = row(ev.target); if (r) P.peek.show(r); });
  el.addEventListener("click", async ev => {
    const s = ev.target?.closest?.("button[data-tone]");
    if (s) {   // light / dark: at once, in every module; the menu stays and says what applies now
      ev.stopPropagation();
      await setAll(game.user?.isGM ? TONE_WORLD : TONE_MINE, s.dataset.tone);
      if (POP?.el !== el) return;
      el.innerHTML = menuHtml(hubLook());
      el.querySelector(`button[data-tone="${s.dataset.tone}"]`)?.focus?.();
      return;
    }
    const r = ev.target?.closest?.("button[data-look], button[data-table]");
    if (!r || r.disabled) return;
    closeLook(true);
    if (r.dataset.table !== undefined) await setAll(WORLD, r.dataset.table);
    else await setAll(MINE, r.dataset.look);
  });
  const on = el.querySelector(".ru-lm-row.on") ?? el.querySelector(".ru-lm-row[data-look]");
  on?.focus?.({ preventScroll: true });
  if (on) P.peek.show(on);   // pressing the button shows the sample at once; pointing at a row shows that one
  return el;
}

/** Every look some Rutz module offers (the borrowed module's order first), with its label: [[value, label]], "gm" first. */
function allLooks(from) {
  const reg = looksReg(), out = new Map();
  for (const id of [from, ...[...(reg?.mods?.keys() ?? [])].filter(i => i !== from)]) {
    for (const [k, label] of Object.entries(sconf(id, MINE)?.choices ?? {})) if (!out.has(k)) out.set(k, loc(label) || k);
  }
  return [...out];
}

/** The menu (the classes of rutz-looks.mjs's menu, so it looks the same): the looks, light / dark, the GM's "make it the table default". */
function menuHtml(state) {
  const reg = looksReg(), from = state.from, cur = sval(from, MINE, "gm"), gm = !!game.user?.isGM;
  const rows = allLooks(from).map(([k, label]) => {
    const on = k === cur;
    const extra = k === "gm" ? `<small>${esc(lookLabel(from, sval(from, WORLD)))}</small>` : "";
    return `<button type="button" role="menuitemradio" aria-checked="${on}" class="ru-lm-row${on ? " on" : ""}" data-look="${esc(k)}"><i class="fa-solid fa-check"></i><span>${esc(label)}</span>${extra}</button>`;
  }).join("");
  const tcur = gm ? sget(from, TONE_WORLD, "auto") : sget(from, TONE_MINE, "gm");
  const segs = (gm ? TONES : ["gm", ...TONES]).map(v => `<button type="button" class="ru-lm-seg${v === tcur ? " on" : ""}" data-tone="${v}" aria-pressed="${v === tcur}">${esc(tx(v))}</button>`).join("");
  const now = toned(reg?.mods?.get?.(from), state.look) ? `${esc(tx(toneChoice(from)))} · ${esc(tx(`now${toneNow(from)}`))}` : esc(tx("darkOnly", { look: state.name }));
  const tone = `<div class="ru-lm-tone" role="group" aria-label="${esc(tx(gm ? "toneTable" : "tone"))}"><span class="ru-lm-lbl">${esc(tx(gm ? "toneTable" : "tone"))}</span><span class="ru-lm-segs">${segs}</span><small class="ru-lm-now">${now}</small></div>`;
  const table = gm ? `<hr><button type="button" class="ru-lm-row ru-lm-table" data-table="${esc(state.look)}"${sval(from, WORLD) === state.look ? " disabled" : ""}><i class="fa-solid fa-users"></i><span>${esc(tx("table"))}</span></button>` : "";
  return `<div class="ru-lm-head">${esc(tx("menuHead", { n: reg?.mods?.size ?? 0 }))}</div>${rows}<hr>${tone}${table}`;
}

/**
 * The sample beside the menu (rutz-looks.mjs's .ru-lookpeek): the look of the row pointed at or focused ("gm": the table's), drawn
 * by a module that offers it. Right of the menu, else left, else under or over it — never on it, inside the screen; no pointer, no focus.
 */
function menuPeek(menu) {
  const P = { el: null, look: "" };
  P.hide = () => {
    const el = P.el;
    if (!el) return;
    P.el = null; P.look = "";
    try { if (el.matches?.(":popover-open")) el.hidePopover(); } catch (_) { /* gone */ }
    el.remove();
  };
  const place = () => {
    const el = P.el, [vw, vh] = viewport(), r = menu.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, gap = 6;
    const clampY = y => Math.max(4, Math.min(y, vh - h - 4)), clampX = x => Math.max(4, Math.min(x, vw - w - 4));
    let left = null, top = null;
    if (h <= vh - 8 && r.right + gap + w <= vw - 4) { left = r.right + gap; top = clampY(r.top); }
    else if (h <= vh - 8 && r.left - gap - w >= 4) { left = r.left - gap - w; top = clampY(r.top); }
    else if (w <= vw - 8 && r.bottom + gap + h <= vh - 4) { left = clampX(r.left); top = r.bottom + gap; }
    else if (w <= vw - 8 && r.top - gap - h >= 4) { left = clampX(r.left); top = r.top - gap - h; }
    if (left === null) return P.hide();   // no room beside the menu: none rather than over it
    el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`;
  };
  P.show = row => {
    const reg = looksReg(), state = hubLook();
    let v = row?.dataset?.look;
    if (v === "gm") v = sval(state.from, WORLD);
    const ids = [state.from, ...[...(reg?.mods?.keys() ?? [])].filter(i => i !== state.from)];
    const m = ids.map(i => reg?.mods?.get?.(i)).find(x => typeof x?.preview === "function" && offers(x.id, WORLD, v));
    if (!v || !m) return P.hide();
    if (P.el && P.look === v) return;
    let html = "";
    try { html = String(m.preview(v) ?? ""); } catch (_) { html = ""; }
    if (!html) return P.hide();
    if (!P.el) {
      P.el = floating("ru-lookpeek");
      P.el.setAttribute("aria-hidden", "true");
      P.el.inert = true;
    }
    P.el.dataset.look = v;
    P.el.innerHTML = html;
    P.look = v;
    place();
  };
  return P;
}

/** The preview with no looks module on: the hub's own minimal, light and dark (the one Foundry's scheme gives now marked). */
function ownPreview(state) {
  const e = hubEntries()[0];
  const mini = tone => `<div class="rh-mini${tone === state.tone ? " on" : ""}" data-ru-tone="${tone}"><div class="rh-mh"><i class="fa-solid fa-gears"></i><span>${esc(tx("title"))}</span></div>`
    + `<div class="rh-mb"><div class="rh-mt"><span>${esc(e ? short(e.title) : "Rutz")}</span><b>${e?.menus?.length ?? 0}</b></div><div class="rh-mbs">${(e?.menus ?? []).slice(0, 2).map(m => `<span class="rh-mbtn"><i class="${esc(m.icon)}"></i><span>${esc(m.name)}</span></span>`).join("")}</div></div>`
    + `<div class="rh-mcap">${esc(toneWord(tone))}${tone === state.tone ? ` <i class="fa-solid fa-check"></i>` : ""}</div></div>`;
  return `<p class="rh-pk-cap">${esc(tx("ownPeek", { tone: toneWord(state.tone) }))}</p><div class="rh-pk-two">${mini("light")}${mini("dark")}</div><p class="rh-pk-hint">${esc(tx("ownHint"))}</p>`;
}

/**
 * Set a look or tone setting in every Rutz module that offers the value (as rutz-looks.mjs's menu does with "other Rutz modules too":
 * no question — the menu is the question; a look module's own onChange copies and asks nothing for these).
 */
export async function setAll(key, value) {
  const reg = looksReg();
  if (!reg) return 0;
  const look = key === MINE || key === WORLD;
  const ids = [...reg.mods.keys()].filter(id => offers(id, key, value) && sget(id, key) !== value);
  reg.quiet ??= new Map();
  if (look) for (const id of ids) reg.quiet.set(`${id}.${key}`, value);
  const was = reg.copying;
  reg.copying = true;
  let n = 0;
  try { for (const id of ids) { await game.settings.set(id, key, value); n += 1; } }
  catch (err) { console.warn("Rutz settings hub | could not set the look", err); }
  finally {
    reg.copying = was;
    // a world setting's onChange comes back from the server: give it a moment, then forget what it did not take
    if (look) setTimeout(() => { for (const id of ids) if (reg.quiet.get(`${id}.${key}`) === value) reg.quiet.delete(`${id}.${key}`); }, 3000);
  }
  redrawHub();
  return n;
}

/* ---------------- the window ---------------- */

const HUB = (globalThis.__rutzHub ??= {});
/** The open hub drawn again (soon, once): a look, a tone or Foundry's scheme changed. */
function redrawHub() {
  clearTimeout(HUB.timer);
  HUB.timer = setTimeout(() => { const app = globalThis.foundry?.applications?.instances?.get?.(WINDOW); if (app?.rendered) app.render(); }, 40);
}
function hookOnce() {
  if (HUB.hooked || typeof Hooks === "undefined") return;
  HUB.hooked = true;
  const ours = key => key === "core.uiConfig" || /\.(uiTheme|uiThemeWorld|uiTone|uiToneWorld)$/.test(String(key ?? ""));
  Hooks.on("clientSettingChanged", key => { if (ours(key)) redrawHub(); });
  Hooks.on("updateSetting", setting => { if (ours(setting?.key)) redrawHub(); });
  try { globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => redrawHub()); } catch (_) { /* no media queries */ }
}

/** Open the hub (the one already open comes to the front), at the size kept for this browser. */
export function openSettingsHub() {
  hookOnce();
  const AppV2 = foundry.applications.api.ApplicationV2;
  const open = foundry.applications.instances?.get?.(WINDOW);
  if (open) { open.render(true); open.bringToFront?.(); return open; }
  class RutzSettingsHub extends AppV2 {
    static DEFAULT_OPTIONS = { id: WINDOW, classes: ["rutz-hub-app"], window: { title: tx("title"), icon: "fa-solid fa-gears", resizable: true }, position: { width: SIZE.width, height: "auto" } };
    async _renderHTML() { this._rhState = hubLook(); return hubHtml(hubEntries(), this._rhState); }
    _replaceHTML(result, content) {
      const top = content.querySelector(".rutz-hub")?.scrollTop ?? 0;   // drawn again (a look changed): the list stays where it was
      content.innerHTML = result;
      if (top) content.querySelector(".rutz-hub").scrollTop = top;
    }
    async _onFirstRender(...args) {
      await super._onFirstRender?.(...args);
      const el = this.element;
      el.querySelector(".window-content").addEventListener("click", ev => {
        const button = ev.target.closest("button[data-menu]");
        if (button) return void openMenu(button.dataset.menu);
        const look = ev.target.closest("button[data-rh='look']");
        if (look) toggleLook(look, this);
      });
      // the chat cards' own look: at once, every Rutz card on the page
      el.querySelector(".window-content").addEventListener("change", ev => {
        const s = ev.target?.closest?.("select[data-rh='cards'], select[data-rh='cardtone']"), reg = looksReg();
        if (!s || typeof reg?.setCardChoice !== "function") return;
        const row = s.closest(".rh-cards"), look = row?.querySelector("select[data-rh='cards']")?.value ?? "";
        const tone = row?.querySelector("select[data-rh='cardtone']")?.value ?? reg.cardChoice?.()?.tone ?? "auto";
        reg.setCardChoice({ look, tone });
        redrawHub();
      });
      // the grip: the size it is left at is kept for this browser; a double-click goes back to the default size
      const grip = t => t?.closest?.(".window-resize-handle");
      el.addEventListener("pointerdown", ev => {
        if (!grip(ev.target)) return;
        clearTimeout(this._rhT);
        const from = `${el.offsetWidth}x${el.offsetHeight}`;   // (a click that resizes nothing keeps nothing)
        const end = () => {
          globalThis.removeEventListener("pointerup", end, true); globalThis.removeEventListener("pointercancel", end, true);
          this._rhT = setTimeout(() => { if (this.element && `${el.offsetWidth}x${el.offsetHeight}` !== from) this._rhKeepSize(); }, 60);
        };
        globalThis.addEventListener("pointerup", end, true);
        globalThis.addEventListener("pointercancel", end, true);
      }, true);
      el.addEventListener("dblclick", ev => {
        if (!grip(ev.target)) return;
        ev.preventDefault(); ev.stopPropagation();
        clearTimeout(this._rhT);
        saveSize(null);
        this.setPosition({ width: SIZE.width, height: "auto" });
      }, true);
      if (!el.querySelector(".window-resize-handle")) this._rhGrip();
      // the title's pieces follow the width
      try { this._rhSeen = new ResizeObserver(() => { if (this._rhState) fitTitle(this, this._rhState); }); this._rhSeen.observe(el); } catch (_) { /* refit on render only */ }
    }
    async _onRender(...args) {
      await super._onRender?.(...args);
      wearHub(this, this._rhState ?? hubLook());
    }
    /** Inside the limits and the screen; a window not resized yet keeps the natural height up to SIZE.auto of the screen (.rh-auto). */
    _updatePosition(position) {
      const el = this.element;
      if (position && !this.minimized && !el?.classList?.contains("minimized")) {
        Object.assign(position, clampSize(position));
        el?.classList?.toggle("rh-auto", position.height === "auto");
      }
      return super._updatePosition ? super._updatePosition(position) : position;
    }
    _rhKeepSize() {
      const el = this.element;
      if (!el) return;
      const w = Number(this.position?.width), h = Number(this.position?.height);
      saveSize({ width: w > 0 ? w : el.offsetWidth, height: h > 0 ? h : el.offsetHeight });
    }
    /** A grip of our own where Foundry gives none. */
    _rhGrip() {
      const g = document.createElement("div");
      g.className = "window-resize-handle rh-grip";
      g.addEventListener("pointerdown", ev => {
        if (ev.button !== 0) return;
        ev.preventDefault(); ev.stopPropagation();
        const r = this.element.getBoundingClientRect(), x = ev.clientX, y = ev.clientY;
        const move = e => this.setPosition({ width: r.width + e.clientX - x, height: r.height + e.clientY - y });
        const up = () => { globalThis.removeEventListener("pointermove", move); globalThis.removeEventListener("pointerup", up); };
        globalThis.addEventListener("pointermove", move);
        globalThis.addEventListener("pointerup", up);
      });
      this.element.append(g);
    }
    _onClose(...args) {
      closeLook();
      this._rhSeen?.disconnect?.();
      return super._onClose?.(...args);
    }
  }
  const size = savedSize();
  const app = new RutzSettingsHub(size ? { position: { width: size.width, height: size.height } } : {});
  app.render(true);
  return app;
}

/** The toolbar button, or null when this user has nothing to open or pick. */
export function settingsHubTool(order = 90) {
  if (!hubEntries().length && !cardRow()) return null;   // (a player with no settings to open still picks the chat cards' look here)
  const run = (game.release?.generation ?? 13) >= 13 ? { onChange: () => openSettingsHub() } : { onClick: () => openSettingsHub() };
  return { name: TOOL, title: tx("title"), icon: "fa-solid fa-gears", order, button: true, visible: true, ...run };
}

/* ---------------- style: the same in every look (its tokens come from the look's sheet, or from the minimal below) ---------------- */

function hubStyle() {
  return `<style>
@layer modules {
  #rutz-settings-hub.ru-own :is(.window-header, .window-content), #rutz-settings-hub.ru-own :is(.window-header, .window-content) :not(i, [class*="fa-"], svg, svg *),
  .rh-peek, .rh-peek :not(i, [class*="fa-"]) { font-family: var(--ru-face) !important; }
}
#rutz-settings-hub:not(.minimized) { min-width: ${SIZE.minW}px; min-height: ${SIZE.minH}px; max-width: calc(100vw - ${2 * SIZE.edge}px); max-height: calc(100vh - ${2 * SIZE.edge}px); }
#rutz-settings-hub.rh-auto:not(.minimized) { max-height: min(${Math.round(SIZE.auto * 100)}vh, calc(100vh - ${2 * SIZE.edge}px)); }
#rutz-settings-hub > .window-content { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; padding: 0; overflow: hidden; }
#rutz-settings-hub .window-resize-handle { position: absolute; z-index: 5; inset: auto 0 0 auto; width: 18px; height: 18px; margin: 0; padding: 0; border: 0; border-radius: 0;
  background: linear-gradient(135deg, transparent 0 40%, var(--mut) 40% 48%, transparent 48% 60%, var(--mut) 60% 68%, transparent 68% 80%, var(--mut) 80% 88%, transparent 88%); filter: none; opacity: .85; cursor: nwse-resize; touch-action: none; }
#rutz-settings-hub .window-resize-handle > * { display: none; }
#rutz-settings-hub .window-resize-handle:hover { opacity: 1; }
#rutz-settings-hub .rutz-hub {
  --h-line: var(--line); --h-count: var(--key-tx, var(--key)); --h-face: var(--disp-s, var(--sans));
  flex: 1 1 auto; min-height: 0; display: block; margin: 0; padding: 4px 16px 12px; overflow: hidden auto; overscroll-behavior: contain; color: var(--ink); font-size: .8125rem; line-height: 1.4; max-height: none;
  .rh-look { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 8px 0 4px; padding: 7px 10px; background: var(--card-solid); border: 1px solid var(--rule); font-size: .75rem; color: var(--mut); }
  .rh-look b { color: var(--ink); font-weight: 700; }
  .rh-sw { flex: none; width: 12px; height: 12px; background: var(--key); }
  .rh-lt { flex: 1 1 12em; min-width: 0; word-break: keep-all; overflow-wrap: anywhere; }
  .rh-cards { margin-top: 0; } .rh-ci { flex: none; width: 12px; font-size: var(--font-size-11, 11px); text-align: center; color: var(--key-tx, var(--key)); }
  .rh-cs { flex: 0 1 auto; display: flex; flex-wrap: wrap; gap: 4px; margin-left: auto; max-width: 100%; }
  .rh-cs select { flex: 0 1 auto; width: auto; max-width: 100%; height: 1.75rem; min-height: 0; margin: 0; padding: 0 4px; background: var(--card-solid); border: 1px solid var(--rule2); border-radius: 0; box-shadow: none; color: var(--ink); --ru-face: var(--sans); font-family: var(--sans); font-size: .75rem; }
  .rh-cs select:focus-visible { outline: 2px solid var(--key); outline-offset: 1px; }
  .rh-mod { display: block; margin: 0; padding: 12px 0 2px; border: 0; }
  .rh-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin: 0 0 8px; padding: 0 0 5px; border: 0; border-bottom: 2px solid var(--h-line); --ru-face: var(--h-face); font-family: var(--h-face); font-size: .9375rem; font-weight: var(--pri-w, 700); line-height: 1.25; color: var(--ink); text-shadow: none; }
  .rh-name { min-width: 0; word-break: keep-all; overflow-wrap: anywhere; }
  .rh-lk { font-size: .6875rem; color: var(--mut); }
  .rh-n { margin-left: auto; --ru-face: var(--num, var(--sans)); font-family: var(--num, var(--sans)); font-size: .75rem; font-weight: 700; color: var(--h-count); }
  .rh-btns { display: flex; flex-wrap: wrap; gap: 6px; }
  & button:is(.rh-b, .rh-sm) { flex: 0 1 auto; display: inline-flex; align-items: center; justify-content: flex-start; gap: 7px; width: auto; max-width: 100%; min-width: 0; height: auto; min-height: 1.875rem; margin: 0; padding: 4px 11px;
    background: var(--btn); border: var(--btn-line, 1px solid var(--rule2)); border-radius: 0; box-shadow: none; color: var(--btn-ink); --ru-face: var(--sans); font-family: var(--sans); font-size: .78125rem; font-weight: 600; line-height: 1.25;
    text-align: left; white-space: normal; word-break: keep-all; overflow-wrap: anywhere; text-shadow: none; letter-spacing: 0; cursor: pointer; }
  & button:is(.rh-b, .rh-sm) i { flex: none; width: 14px; margin: 0; text-align: center; color: var(--key-tx, var(--key)); }
  & button:is(.rh-b, .rh-sm) span { min-width: 0; }
  & button:is(.rh-b, .rh-sm):is(:hover, :focus-visible) { background: var(--ink); border-color: var(--ink); color: var(--card-solid); outline: none; }
  & button:is(.rh-b, .rh-sm):focus-visible { outline: 2px solid var(--key); outline-offset: 1px; }
  & button.rh-sm { flex: none; margin-left: auto; min-height: 1.5rem; padding: 2px 8px; font-size: .71875rem; }
  .rh-none { margin: 12px 0; color: var(--mut); }
}
#rutz-settings-hub .rh-foot { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 2px 12px; margin: 0; padding: 7px 28px 9px 16px; border: 0; border-top: var(--foot-line, 1px solid var(--rule)); background: none; font-size: .75rem; line-height: 1.35; color: var(--mut); }
#rutz-settings-hub .rh-foot a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--key); text-underline-offset: 3px; overflow-wrap: anywhere; }
/* each look's own mark, once */
#rutz-settings-hub[data-ru="flyer"] .rutz-hub { --h-line: var(--paper);
  .rh-h { font-weight: 800; } .rh-h::before { content: ""; flex: none; width: 10px; height: 10px; background: var(--key); transform: rotate(-8deg) translateY(1px); }
  & button:is(.rh-b, .rh-sm) { border-width: 2px; } }
#rutz-settings-hub[data-ru="deep"] .rutz-hub { --h-line: transparent; --h-count: var(--key);
  .rh-h { position: relative; letter-spacing: .12em; font-weight: 600; } .rh-h::after { content: ""; position: absolute; left: 0; right: 0; bottom: -2px; height: 1px; background: linear-gradient(90deg, var(--key), #39c6ff00 80%); }
  .rh-look { background: #ffffff0d; border-color: #ffffff26; } & button:is(.rh-b, .rh-sm) { border: 1px solid #ffffff40; } & button:is(.rh-b, .rh-sm) i { color: var(--key); } }
#rutz-settings-hub[data-ru="ledger"] .rutz-hub { --h-line: #5d4a1e; --h-face: "RU Myeongjo", serif; --h-count: var(--gold);
  .rh-h { border-bottom: 3px double var(--h-line); font-weight: 800; letter-spacing: .06em; } .rh-h::before { content: "◆"; font-size: calc(var(--font-size-16, 16px) * 0.5625); color: var(--gold); }
  & button:is(.rh-b, .rh-sm) i { color: var(--gold); } .rh-look { background: #f7f0dd; border-color: #cbb98a; } .rh-sw { background: var(--navy); box-shadow: 0 0 0 2px var(--gold2); } }
#rutz-settings-hub[data-ru="ledger"][data-ru-tone="dark"] .rutz-hub { --h-line: #8a7244; .rh-look { background: #2a2219; border-color: #8a7244; } & button:is(.rh-b, .rh-sm) i { color: var(--gold2); } }
#rutz-settings-hub[data-ru="genko"] .rutz-hub { --h-line: var(--ink); --h-face: "RU Myeongjo", serif; --h-count: var(--red);
  .rh-h { font-weight: 800; } .rh-h::before { content: ""; flex: none; width: 9px; height: 9px; background: var(--red); }
  .rh-n { --ru-face: "RU Dohyeon", var(--sans); font-family: "RU Dohyeon", var(--sans); font-weight: 400; font-size: .8125rem; }
  & button:is(.rh-b, .rh-sm) { border-width: 2px; } & button:is(.rh-b, .rh-sm) i { color: var(--red); } }
#rutz-settings-hub[data-ru="genko"][data-ru-tone="dark"] .rutz-hub { --h-line: #eceee4b3; --h-count: #ff9d8f; & button:is(.rh-b, .rh-sm) i { color: #ff9d8f; } .rh-look { background: #17231d; } }
#rutz-settings-hub:is([data-ru="minimal"], .ru-own):not([data-ru-tone="dark"]) .rutz-hub { --h-line: #111; --h-count: #111;
  .rh-h { font-weight: 700; } .rh-h::after { content: ""; order: -1; flex: none; width: 9px; height: 9px; background: var(--key); align-self: center; }
  & button:is(.rh-b, .rh-sm) { border-width: 2px; } & button:is(.rh-b, .rh-sm) i { color: #111; } .rh-look { background: #fff; } }
#rutz-settings-hub:is([data-ru="minimal"], .ru-own)[data-ru-tone="dark"] .rutz-hub { --h-line: #2d2d2a; --h-count: var(--key);
  .rh-h { font-size: .75rem; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; border-bottom-width: 1px; } .rh-h::before { content: ""; flex: none; width: 8px; height: 8px; background: var(--key); align-self: center; }
  .rh-h :is(.rh-n, .rh-lk) { text-transform: none; letter-spacing: 0; } & button:is(.rh-b, .rh-sm) i { color: var(--key); } }
#rutz-settings-hub button.rh-lookbtn { flex: none; }
/* no looks module on: the hub's own minimal, in system fonts, light or dark as Foundry (its preview's samples share the tokens) */
:is(#rutz-settings-hub.ru-own, .rh-mini) { --sans: system-ui, -apple-system, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; --ru-face: var(--sans); --disp-s: var(--sans); --num: var(--sans); }
:is(#rutz-settings-hub.ru-own, .rh-mini):not([data-ru-tone="dark"]) { --bg: #f4f3ef; --ink: #111; --mut: #5c5b56; --key: #ff4a1c; --key-tx: #c23a12; --line: #111; --rule: #d2d0c9; --rule2: #111; --card-solid: #fff; --btn: transparent; --btn-ink: #111; --btn-line: 2px solid #111; --foot-line: 2px solid #111; --scroll: #11111180; --bar-bg: #e8e6df; --bar-lc: #cfccc4; color-scheme: light; }
:is(#rutz-settings-hub.ru-own, .rh-mini)[data-ru-tone="dark"] { --bg: #0e0e0d; --ink: #f2f1eb; --mut: #a3a198; --key: #ffcf1a; --key-tx: #ffcf1a; --line: #2d2d2a; --rule: #2d2d2a; --rule2: #55544e; --card-solid: #1a1a18; --btn: transparent; --btn-ink: #f2f1eb; --btn-line: 1px solid #6a6963; --foot-line: 1px solid #2d2d2a; --scroll: #55544e; --bar-bg: #181817; --bar-lc: #2d2d2a; color-scheme: dark; }
/* its header, two rows as the looks modules' windows: a bar with the buttons (its own tone, a divider), then the title on a line of its own */
#rutz-settings-hub.ru-own { background: var(--bg); color: var(--ink); border: 0; border-radius: 0; backdrop-filter: none; scrollbar-color: var(--scroll) transparent; box-shadow: 0 0 0 1px #111, 0 18px 36px #0000005c;
  .rutz-hub { scrollbar-color: var(--scroll) transparent; }
  .window-header { position: relative; z-index: 2; display: flex; flex: 0 0 auto; height: auto; min-height: 0; flex-wrap: wrap; align-items: center; align-content: flex-start; justify-content: flex-end; gap: 0;
    padding: 6px 4px 0 16px; background: var(--bg); color: var(--ink); border: 0; border-bottom: 2px solid #111; box-shadow: inset 0 6px 0 #111; font-family: var(--sans); }
  .window-header::before { content: ""; position: absolute; z-index: -1; left: 0; right: 0; top: 6px; height: 31px; box-sizing: border-box; background: var(--bar-bg); border-bottom: 1px solid var(--bar-lc); pointer-events: none; }
  .window-header .window-icon { display: none; }
  .window-header > .header-control { order: 1; flex: 0 0 28px; width: 28px; height: 30px; min-height: 0; margin: 0; padding: 0; font-size: var(--font-size-13, 13px); line-height: 1; background: none; border: 0; box-shadow: none; color: inherit; opacity: .8; }
  .window-header > .header-control:hover { opacity: 1; }
  .window-title { order: 2; flex: 1 0 100%; box-sizing: border-box; display: flex; align-items: center; min-width: 0; min-height: 44px; margin: 1px 0 0; padding: 7px 12px 7px 0; border: 0;
    font-family: var(--sans); font-size: var(--font-size-16, 16px); font-weight: 700; line-height: 1.25; color: inherit; text-shadow: none; overflow: hidden; white-space: normal; overflow-wrap: anywhere; } }
#rutz-settings-hub.ru-own.minimized { .window-header { flex: 1 1 auto; flex-wrap: nowrap; align-content: center; justify-content: flex-start; padding-left: 12px; }
  .window-header::before { bottom: 0; height: auto; border-bottom: 0; }
  .window-title { order: 0; display: block; flex: 1 1 auto; min-height: 0; margin: 0; padding: 0 6px 0 0; font-size: var(--font-size-13, 13px); white-space: nowrap; text-overflow: ellipsis; }
  :is(.window-content, .window-resize-handle) { display: none; } }
#rutz-settings-hub.ru-own[data-ru-tone="dark"] { box-shadow: 0 0 0 1px #000, 0 0 0 2px #2d2d2a, 0 16px 34px #000000b3;
  .window-header { padding-top: 0; border-bottom: 1px solid #2d2d2a; box-shadow: none; }
  .window-header::before { top: 0; }
  .window-title { min-height: 40px; font-size: calc(var(--font-size-16, 16px) * 0.78125); letter-spacing: .16em; text-transform: uppercase; }
  .window-title::before { content: ""; display: inline-block; width: 9px; height: 9px; margin-right: 12px; background: var(--key); } }
/* its preview (the palette button with no looks module on): over every window, beside nothing */
.rh-peek { position: fixed; inset: auto; z-index: 10000; box-sizing: border-box; width: 430px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); margin: 0; padding: 8px 10px 6px; overflow: auto; background: #1b1d23; color: #e9e7e2; border: 1px solid #ffffff33; border-radius: 6px; box-shadow: 0 8px 24px #000000a6;
  --ru-face: system-ui, -apple-system, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; font: 400 12.5px/1.35 var(--ru-face); text-align: left;
  .rh-pk-cap, .rh-pk-hint { margin: 0 2px 8px; } .rh-pk-hint { margin: 8px 2px 2px; font-size: calc(var(--font-size-16, 16px) * 0.71875); color: #a7a59f; }
  .rh-pk-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; } }
.rh-mini { --ru-face: var(--sans); display: flex; flex-direction: column; min-width: 0; background: var(--bg); color: var(--ink); font: 400 12px/1.3 var(--sans); box-shadow: 0 0 0 1px #000000a6;
  .rh-mh { display: flex; align-items: center; gap: 7px; height: 30px; padding: 3px 8px 0; border-bottom: 2px solid #111; box-shadow: inset 0 4px 0 #111; font-weight: 700; font-size: calc(var(--font-size-16, 16px) * 0.78125); white-space: nowrap; overflow: hidden; }
  .rh-mb { padding: 6px 8px 8px; } .rh-mt { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; padding: 0 0 3px; border-bottom: 2px solid var(--line); font-weight: 700; }
  .rh-mt::before { content: ""; width: 8px; height: 8px; background: var(--key); } .rh-mt b { margin-left: auto; font-size: var(--font-size-11, 11px); color: var(--key-tx); }
  .rh-mbs { display: flex; flex-wrap: wrap; gap: 4px; } .rh-mbtn { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border: var(--btn-line); font-size: var(--font-size-11, 11px); font-weight: 600; } .rh-mbtn i { color: var(--key-tx); }
  .rh-mcap { padding: 4px 8px; border-top: 1px solid var(--rule); font-size: var(--font-size-11, 11px); color: var(--mut); } .rh-mcap i { color: var(--key-tx); } }
.rh-mini[data-ru-tone="dark"] { .rh-mh { height: 27px; padding-top: 0; border-bottom: 1px solid #2d2d2a; box-shadow: none; font-size: calc(var(--font-size-16, 16px) * 0.65625); letter-spacing: .14em; text-transform: uppercase; } .rh-mt { border-bottom-width: 1px; } }
.rh-mini.on { box-shadow: 0 0 0 2px #7fc3ff; }
@media (prefers-reduced-motion: no-preference) { .rh-peek { animation: rh-in .12s ease-out; } @keyframes rh-in { from { opacity: 0; } } }
</style>`;
}
