import { MODULE_ID, esc, setting, t } from "./shared.mjs";

/*
 * Repeated action cards fold in combat (PF2e).
 * The second and later use of the same action by the same character in one combat is drawn as one line
 * (face, action cost, name, "×N this combat") with a button that opens the full card again.
 * Only how the card is drawn changes: no message is edited or deleted, every client folds and opens it on its own,
 * and the first use stays full. Counts follow the chat log, per combat and per character + action.
 * Folded: item cards (actions, feats, items: flags.pf2e.origin), actions with a self-effect used from the sheet (context
 * "self-effect"; the line keeps a small "Apply Effect" button that presses PF2e's own) and PF2e's short action lines
 * (Raise a Shield, Parry, Take Cover, grips: an h4.action flavor over an .action-content line).
 * Never: rolls (attacks, damage, checks), spells (their buttons are used every cast), damage taken.
 * PF2e Workbench: both run. Workbench only hides the description inside a card; this hides the whole card
 * behind one line, and an opened card keeps Workbench's own collapse. The line holds no element Workbench's
 * click handler reacts to (strong, .card-header, h4.action, eye icons).
 */

const FOLD_FLAG = "pkhFold";
const opened = new Set();          // message ids opened on this screen (kept across re-renders and in a popped-out chat)
let uid = 0;

/* ---------------- what a message is ---------------- */

const norm = s => String(s ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const kebab = s => String(s).replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2").toLowerCase();
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
const plain = html => String(html ?? "").replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e) => ENTITIES[e]).replace(/\s+/g, " ").trim();

/** PF2e's action titles (PF2E.Actions.<Key>.…Title, in this language and in English) → the action's slug, so "방패 들기" and "Raise a Shield" are one action. */
let titleSlugs = null;
function slugOfTitle(title) {
  if (!titleSlugs) {
    titleSlugs = new Map();
    const i18n = globalThis.game?.i18n;
    for (const tree of [i18n?._fallback?.PF2E?.Actions, i18n?.translations?.PF2E?.Actions]) {
      for (const [key, node] of Object.entries(tree ?? {})) {
        if (!node || typeof node !== "object") continue;
        for (const [k, v] of Object.entries(node)) if (/Title$/.test(k) && typeof v === "string" && v.trim()) titleSlugs.set(norm(v), kebab(key));
      }
    }
  }
  return titleSlugs.get(norm(title)) ?? norm(title);
}

/** "a:<actor id>" for a linked actor, "t:<token id>" for an unlinked token (three goblins are three characters). */
export function actorKeyOf(message) {
  const uuid = String(message?.flags?.pf2e?.origin?.actor ?? "");
  const tok = /Token\.([^.]+)\.Actor\./.exec(uuid);
  if (tok) return `t:${tok[1]}`;
  const act = /^Actor\.([^.]+)$/.exec(uuid);
  if (act) return `a:${act[1]}`;
  const sp = message?.speaker ?? {};
  const doc = sp.token ? globalThis.game?.scenes?.get?.(sp.scene)?.tokens?.get?.(sp.token) : null;
  if (doc && doc.actorLink === false) return `t:${sp.token}`;
  if (sp.actor) return `a:${sp.actor}`;
  return sp.token ? `t:${sp.token}` : null;
}

function itemSlug(origin) {
  const opt = (origin.rollOptions ?? []).find(o => typeof o === "string" && o.startsWith("origin:item:slug:"));
  if (opt) return opt.slice("origin:item:slug:".length);
  let item = null;
  try { item = globalThis.fromUuidSync?.(origin.uuid) ?? null; } catch (_) { item = null; }
  if (item?.slug) return item.slug;
  if (item?.name) return norm(item.name);
  const id = /Item\.([^.]+)$/.exec(String(origin.uuid))?.[1];
  return id ? `id:${id}` : null;
}

const ACTION_H4 = /<h4\b[^>]*\bclass="[^"]*\baction\b[^"]*"[^>]*>([\s\S]*?)<\/h4>/i;
const actorOf = message => message?.actor ?? message?.speakerActor ?? globalThis.game?.actors?.get?.(message?.speaker?.actor) ?? null;

/**
 * What can fold: { key, kind, name } or null. Reads flags and the stored HTML only (no DOM), so the whole log is cheap to scan.
 *   item   — an item card (flags.pf2e.origin) that is not a spell
 *   effect — an action with a self-effect used from the sheet (context "self-effect": its item on the speaker, an h4.action flavor)
 *   emote  — PF2e's short action line: an h4.action title in the flavor, an .action-content line as the content
 */
export function foldKeyOf(message) {
  if (!message || message.rolls?.length || message.isRoll) return null;
  const pf2e = message.flags?.pf2e ?? {};
  if (pf2e.appliedDamage || pf2e.casting) return null;
  const ctx = pf2e.context;
  if (ctx && ctx.type !== "self-effect") return null;
  const who = actorKeyOf(message);
  if (!who) return null;
  const origin = pf2e.origin;
  if (origin?.uuid) {
    if (origin.type === "spell") return null;
    const slug = itemSlug(origin);
    return slug ? { key: `${who}|${slug}`, kind: "item", name: "" } : null;
  }
  const h4 = ACTION_H4.exec(String(message.flavor ?? ""));
  const title = h4 ? plain(/<strong\b[^>]*>([\s\S]*?)<\/strong>/i.exec(h4[1])?.[1] ?? "") : "";
  if (ctx) {
    const item = ctx.item ? actorOf(message)?.items?.get?.(ctx.item) ?? null : null;
    const slug = item?.slug || (title ? slugOfTitle(title) : "") || (item?.name ? norm(item.name) : "") || (ctx.item ? `id:${ctx.item}` : "");
    return slug ? { key: `${who}|${slug}`, kind: "effect", name: title || item?.name || "" } : null;
  }
  if (!title || !/\baction-content\b/.test(String(message.content ?? ""))) return null;
  return { key: `${who}|${slugOfTitle(title)}`, kind: "emote", name: title };
}

/* ---------------- which combat ---------------- */

const createdAt = c => Number(c?._stats?.createdTime) || 0;
const sceneOf = c => c?.scene?.id ?? c?._source?.scene ?? null;

/**
 * Where a combat starts in the log: its first initiative roll (fights are often prepared ahead), else its creation.
 * A combat with no creation time is never counted.
 */
function combatStarts(messages) {
  const out = new Map();
  for (const c of globalThis.game?.combats ?? []) {
    if (!c?.started) continue;
    const made = createdAt(c);
    if (!made) continue;
    let from = made;
    for (const m of messages) {
      const ts = Number(m.timestamp) || 0;
      if (ts < made) continue;
      if (m.flags?.core?.initiativeRoll || m.flags?.pf2e?.context?.type === "initiative") { from = ts; break; }
    }
    out.set(c.id, { combat: c, from, scene: sceneOf(c) });
  }
  return out;
}

/** The started combat a message belongs to: the latest one that began before it, on its scene (or one not tied to a scene). */
function combatOf(message, starts) {
  const ts = Number(message.timestamp) || 0;
  const scene = message.speaker?.scene ?? null;
  let best = null;
  for (const s of starts.values()) {
    if (ts < s.from) continue;
    if (scene && s.scene && s.scene !== scene) continue;
    if (!best || s.from > best.from) best = s;
  }
  return best?.combat ?? null;
}

/* ---------------- counting (one pass over the log, kept until it changes) ---------------- */

let ledger = { sig: null, byId: new Map() };

function signature(messages) {
  const last = messages.at?.(-1) ?? messages[messages.length - 1];
  const combats = [...(globalThis.game?.combats ?? [])].map(c => `${c.id}:${c.started ? 1 : 0}:${createdAt(c)}:${sceneOf(c)}`).join(",");
  return `${messages.length}|${last?.id ?? ""}|${combats}`;
}

/** message id → { n, key, kind, name, combat } for every foldable message this user can read, n = its place among the same character's same action in that combat. */
export function foldLedger() {
  const messages = globalThis.game?.messages?.contents ?? [];
  const sig = signature(messages);
  if (sig === ledger.sig) return ledger.byId;
  const byId = new Map();
  const starts = combatStarts(messages);
  if (starts.size) {
    const counts = new Map();
    for (const m of messages) {
      if (m.visible === false || m.isContentVisible === false) continue;
      const info = foldKeyOf(m);
      if (!info) continue;
      const combat = combatOf(m, starts);
      if (!combat) continue;
      const k = `${combat.id}|${info.key}`;
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      byId.set(m.id, { ...info, n, combat: combat.id });
    }
  }
  ledger = { sig, byId };
  return byId;
}

/* ---------------- drawing ---------------- */

const DEFAULT_FACES = new Set(["icons/svg/mystery-man.svg", ""]);

function faceOf(message) {
  const actor = actorOf(message);
  const img = actor?.img ?? "";
  if (!DEFAULT_FACES.has(img)) return img;
  const tok = message.token?.texture?.src ?? actor?.prototypeToken?.texture?.src ?? "";
  return tok || message.author?.avatar || "icons/svg/mystery-man.svg";
}

/** The action's name and cost as PF2e printed them on the card. */
function readCard(el, info) {
  const head = el.querySelector(".message-content .card-header h3, .message-content header h3")
    ?? el.querySelector(".flavor-text h4.action, .message-header h4.action, h4.action");
  const glyph = head?.querySelector(".action-glyph")?.textContent?.trim() ?? "";
  let name = "";
  if (head) {
    const copy = head.cloneNode(true);
    copy.querySelectorAll(".action-glyph").forEach(g => g.remove());
    name = (copy.querySelector("strong")?.textContent ?? copy.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  return { glyph, name: name || info.name || "?" };
}

/** PF2e's "Apply Effect" button of a self-effect card (left in the card; the line gets a small copy that presses it). */
const APPLY = ':scope > .message-content button[data-action="apply-effect"]';

function lineHtml({ face, glyph, name, n, open, id, apply }) {
  const label = esc(t(open ? "Chat.Fold.Close" : "Chat.Fold.Open"));
  return `<img class="pkh-fold-face" src="${esc(face)}" alt="">`
    + (glyph ? `<span class="pkh-fold-glyph action-glyph">${esc(glyph)}</span>` : "")
    + `<span class="pkh-fold-name">${esc(name)}</span>`
    + `<span class="pkh-fold-count">${esc(t("Chat.Fold.Count", { n }))}</span>`
    + (apply ? `<button type="button" class="pkh-fold-apply" aria-label="${esc(apply)}" data-tooltip="${esc(apply)}"><i class="fa-solid fa-wand-magic-sparkles" inert></i></button>` : "")
    + `<button type="button" class="pkh-fold-toggle" aria-expanded="${open}" aria-controls="${id}" aria-label="${label}" data-tooltip="${label}">`
    + `<i class="fa-solid ${open ? "fa-chevron-up" : "fa-chevron-down"}" inert></i></button>`;
}

function setOpen(li, open) {
  li.classList.toggle("pkh-fold-open", open);
  const button = li.querySelector(":scope > .pkh-fold-line .pkh-fold-toggle");
  if (!button) return;
  const label = t(open ? "Chat.Fold.Close" : "Chat.Fold.Open");
  button.setAttribute("aria-expanded", String(open));
  button.setAttribute("aria-label", label);
  button.dataset.tooltip = label;
  const icon = button.querySelector("i");
  if (icon) icon.className = `fa-solid ${open ? "fa-chevron-up" : "fa-chevron-down"}`;
}

/** Open or fold one message everywhere it is drawn on this screen (chat log, popped-out chat, notifications). */
export function toggleFold(id, open = !opened.has(id), from = null) {
  if (open) opened.add(id); else opened.delete(id);
  const sel = `.pkh-fold[data-message-id="${globalThis.CSS?.escape ? CSS.escape(id) : id}"]`;
  for (const li of document.querySelectorAll(sel)) setOpen(li, open);
  if (from && open) from.closest(".pkh-fold")?.scrollIntoView?.({ block: "nearest" });
}

/** renderChatMessageHTML (and the pre-v13 renderChatMessage): fold the card when it repeats an action in this combat. */
export function foldCard(message, html) {
  const li = html instanceof HTMLElement ? html : html?.[0];
  if (!li || li.dataset[FOLD_FLAG] || !message?.id) return false;
  if (!globalThis.game?.messages?.get?.(message.id)) return false;        // a preview, not a posted message
  if (message.isContentVisible === false) return false;
  const entry = foldLedger().get(message.id);
  if (!entry || entry.n < 2) return false;
  const { glyph, name } = readCard(li, entry);
  const open = opened.has(message.id);
  const id = `pkh-fold-${++uid}`;
  li.dataset[FOLD_FLAG] = String(entry.n);
  li.classList.add("pkh-fold");
  if (open) li.classList.add("pkh-fold-open");
  const content = li.querySelector(":scope > .message-content");
  if (content && !content.id) content.id = id;
  // PF2e leaves "owner" buttons to the actor's owners: the copy follows the same rule.
  const realApply = li.querySelector(APPLY);
  const apply = realApply && (actorOf(message)?.isOwner ?? globalThis.game?.user?.isGM) ? (realApply.textContent.replace(/\s+/g, " ").trim() || t("Chat.Fold.Apply")) : "";
  const line = document.createElement("div");
  line.className = "pkh-fold-line";
  line.innerHTML = lineHtml({ face: faceOf(message), glyph, name, n: entry.n, open, id: content?.id ?? id, apply });
  // The whole line opens it; the button is the keyboard / screen-reader way. The effect copy presses PF2e's own button.
  line.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.target.closest?.(".pkh-fold-apply")) {
      const real = li.querySelector(APPLY);
      if (real && !real.disabled) real.click();
      return;
    }
    toggleFold(message.id, undefined, line);
  });
  li.prepend(line);
  return true;
}

/* ---------------- wiring ---------------- */

const applyBodyClass = () => document.body?.classList.toggle("pkh-chat-fold", setting("chatFold", true) !== false);

export function registerChatFoldSettings() {
  game.settings.register(MODULE_ID, "chatFold", {
    name: "PKH.Settings.chatFold.Name", hint: "PKH.Settings.chatFold.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: applyBodyClass
  });
}

/** At init: render hooks now, so the cards drawn at start-up fold too. The setting only switches a body class, so turning it off or on needs no redraw. */
export function initChatFold() {
  applyBodyClass();
  const run = (message, html) => {
    try { foldCard(message, html); } catch (err) { console.warn(`${MODULE_ID} | chat fold`, err); }
  };
  Hooks.on("renderChatMessageHTML", run);
  if (Number(game.release?.generation ?? 13) < 13) Hooks.on("renderChatMessage", run);
  Hooks.on("i18nInit", () => { titleSlugs = null; });
}
