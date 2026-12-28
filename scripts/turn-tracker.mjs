import { MODULE_ID, boardViewportRect, esc, lookAtToken, setting, t } from "./shared.mjs";
import { TurnMarker2D } from "./turn-marker.mjs";
import { healthChanged, healthOf } from "./systems.mjs";

/*
 * Turn tracker: a light, Baldur's-Gate-3-style strip at the top of the screen showing whose turn it is, who is next, the round and initiative. Portraits run in turn order from the active combatant; a round marker sits where the order wraps.
 * - No templates or stat tooltips (left to the HUD).
 * - Redraws only when the combat changes, batched into one animation frame; nodes are reused so images do not reload.
 * - Nothing here depends on PF2e.
 * Big fights: portraits never shrink. Neighbouring copies of a creature fold into one (xn), as many as fit are shown plus a "+n" chip, and the chip opens a scrollable row.
 * Hidden while Carousel Combat Tracker (combat-tracker-dock) is active.
 */

const DISPOSITION = { "-2": "secret", "-1": "hostile", "0": "neutral", "1": "friendly" };
const VIDEO = /\.(webm|mp4|m4v|ogv)(\?|$)/i;
const ACTIVE_SCALE = 1.2;
const GAP = 6;
const DIVIDER_WIDTH = 22;
const MORE_WIDTH = 50;
/** A click on your own portrait right after the turn changed is almost always a double click. */
const END_TURN_GUARD_MS = 900;

/** Combatants in the order they act from now on, with a marker where the next round starts. */
export function turnSequence(turns, { started, turn, round, include }) {
  const list = Array.isArray(turns) ? turns : [];
  if (!list.length) return [];
  if (!started) return list.filter(include).map(c => ({ c }));

  const current = Math.clamp(Number(turn) || 0, 0, list.length - 1);
  const ahead = list.slice(current).filter(include).map(c => ({ c }));
  const after = list.slice(0, current).filter(include).map(c => ({ c }));
  // Everyone after the marker acts next round. No marker at either end: none
  // after the last combatant, and none in front when the one acting now is
  // hidden from this viewer (that would give the hidden turn away).
  const seq = [...ahead];
  if (ahead.length && after.length) seq.push({ divider: (Number(round) || 1) + 1 });
  seq.push(...after);
  return seq;
}

/**
 * Fold runs of the same creature (same actor, name and picture, same defeated
 * state) into one step with `members`. The one acting now and the one up next
 * always stand alone, so the table can still read the order at a glance.
 */
export function groupSequence(seq, { keyOf, keep = () => false }) {
  const out = [];
  for (const step of seq) {
    if (!step.c) { out.push(step); continue; }
    const key = keep(step.c) ? null : keyOf(step.c);
    const last = out[out.length - 1];
    if (key && last?.key === key) { last.members.push(step.c); continue; }
    out.push({ c: step.c, members: [step.c], key });
  }
  return out;
}

/**
 * Cut the sequence to what fits: `budget` pixels, each step costing `widthOf`.
 * The first step (the active combatant) always shows. Returns the visible
 * steps and the combatants left out, without a dangling round marker.
 */
export function windowSequence(steps, { budget, widthOf }) {
  const shown = [];
  let used = 0;
  let i = 0;
  for (; i < steps.length; i++) {
    const w = widthOf(steps[i]);
    if (shown.length && used + w > budget) break;
    shown.push(steps[i]);
    used += w;
  }
  while (shown.length > 1 && shown[shown.length - 1].divider) shown.pop();
  const rest = steps.slice(shown.length).filter(step => step.c);
  const hidden = rest.flatMap(step => step.members ?? [step.c]);
  return { shown, hidden, restSteps: rest };
}

function carouselActive() {
  return !!game.modules.get("combat-tracker-dock")?.active;
}

function enabled() {
  return setting("turnTracker", true) !== false && !carouselActive();
}

const PLACEHOLDER = /mystery-man|(^|\/)icons\/svg\/|default-icons\//;

/** The picture: an image set on the combatant itself, else the actor's portrait, else the token art (Combatant#img prefers the token). Placeholder icons and videos are skipped. Wide pictures are cropped around the horizontal centre from the top (see .frame img in turn-tracker.css). */
export function portraitOf(c) {
  const usable = src => !!src && !VIDEO.test(src) && !PLACEHOLDER.test(src);
  const own = c._source?.img ?? null;
  const actorImg = c.actor?.img;
  const tokenImg = c.token?.texture?.src;
  return [own, actorImg, tokenImg].find(usable) ?? [actorImg, tokenImg].find(src => src && !VIDEO.test(src)) ?? "icons/svg/mystery-man.svg";
}

/** Hit Points left, or null when the actor has none to count. */
function hpValue(actor) {
  const v = Number(healthOf(actor)?.value);
  return Number.isFinite(v) ? v : null;
}

/** This combatant stands for this very actor (an unlinked token's own copy, not every token of the same actor). */
export function combatantOf(c, actor) {
  if (!c || !actor) return false;
  if (actor.isToken) return !!actor.token && c.tokenId === actor.token.id;
  return c.actor === actor || (c.actorId === actor.id && c.token?.actorLink !== false);
}

/** Above 0 HP but still marked dead or defeated in this encounter: take the marks off. */
export async function reviveHealed(actor, combat) {
  if (!actor || !(hpValue(actor) > 0)) return false;
  const dead = globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
  let changed = false;
  for (const c of combat?.combatants ?? []) {
    if (combatantOf(c, actor) && c.defeated) { await c.update({ defeated: false }); changed = true; }
  }
  if (actor.statuses?.has?.(dead)) { await actor.toggleStatusEffect?.(dead, { active: false, overlay: true }); changed = true; }
  return changed;
}

/**
 * alive — fighting (also: back above 0 HP after being knocked out)
 * down  — at 0 HP but not dead: dying / unconscious (shown half grey)
 * dead  — defeated or dead (hidden by default, or grey)
 */
export function lifeState(c) {
  const actor = c.actor;
  // PF2e: system.attributes.hp; other systems: HP left, through systems.mjs.
  const health = healthOf(actor);
  const hp = Number(health?.value);
  // Hit Points only count when there are some to lose: most hazards have none (0 / 0) and still act, they are not "dead".
  const max = Number(health?.max);
  const hasHp = Number.isFinite(hp) && !(Number.isFinite(max) && max <= 0);
  const has = slug => !!(actor?.hasCondition?.(slug) || actor?.statuses?.has?.(slug));
  if (has("dead")) return "dead";
  if (has("dying")) return "down";
  if (hasHp && hp > 0) return "alive";
  if (hasHp && hp <= 0) {
    const playerSide = !!(c.hasPlayerOwner ?? actor?.hasPlayerOwner);
    return (has("unconscious") || playerSide) && !c.isDefeated ? "down" : "dead";
  }
  return c.isDefeated ? "dead" : "alive";
}

/**
 * Initiative that puts `self` right after the one acting now — the table's
 * rule for someone healed back up. One decimal normally; two only when one
 * decimal would collide with the next combatant.
 */
export function initiativeAfter(turns, active, self) {
  const a = Number(active?.initiative);
  if (!Number.isFinite(a)) return null;
  const below = (turns ?? [])
    .filter(t => t !== active && t !== self && Number.isFinite(Number(t?.initiative)) && Number(t.initiative) < a)
    .map(t => Number(t.initiative));
  const next = below.length ? Math.max(...below) : null;
  let target = Math.round((a - 0.1) * 10) / 10;
  if (next !== null && target <= next) target = Math.round(((a + next) / 2) * 100) / 100;
  return target;
}

function nameOf(c) {
  if (game.user.isGM || c.isOwner) return c.name;
  // PF2e can hide NPC names from players; respect it where the system says so.
  const canSee = c.token?.playersCanSeeName;
  return canSee === false ? "???" : c.name;
}

function initiativeText(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "";
  const n = Math.round(Number(value) * 100) / 100;
  return String(n);
}

/** Same creature, as far as the strip is concerned. */
function groupKey(c) {
  if (c.isOwner && !game.user.isGM) return null;            // your own characters never fold
  if (c.hasPlayerOwner) return null;                         // nor anyone's player characters
  const actor = c.actorId ?? c.actor?.id ?? "";
  return [actor, nameOf(c), portraitOf(c), lifeState(c), c.hidden ? "h" : "", c.token?.disposition ?? 0].join("|");
}

/*
 * Pointer on a portrait = pointer on its token: the card hovers the token the way Foundry's own combat tracker does
 * (Token#_onHoverIn / _onHoverOut), so the user's own core "Target" key (Shift adds) and the hover highlight work as on the canvas.
 */

/** The token a portrait stands for: the combatant's, or a folded group's first visible member; null when hidden from this user. */
export function cardToken(combat, id, members = []) {
  if (!combat || !id) return null;
  const ids = String(id).startsWith("g:") && members.length ? members : [String(id).replace(/^g:/, "")];
  for (const cid of ids) {
    const token = combat.combatants?.get?.(cid)?.token?.object;
    if (token && token.visible && !token.document?.isSecret && !token.destroyed) return token;
  }
  return null;
}

/** Hover `next` instead of `prev` (either may be null). Returns what is hovered now; never throws. */
export function swapCardHover(prev, next, event) {
  if (prev === next) return next;
  try { if (prev && prev.hover && !prev.destroyed) prev._onHoverOut?.(event); } catch (err) { console.warn(`${MODULE_ID} | card hover`, err); }
  if (!next || !globalThis.canvas?.ready) return null;
  try {
    if (!next.hover) next._onHoverIn?.(event, { hoverOutOthers: true });
    return next;
  } catch (err) {
    console.warn(`${MODULE_ID} | card hover`, err);
    return null;
  }
}

export class TurnTracker {
  constructor() {
    this.el = null;
    this.list = null;
    this.nodes = new Map();   // step id → <li>
    this.frame = 0;
    this.expanded = false;
    this.activeId = null;
    this.activeSince = 0;
    this.groupCursor = new Map();
  }

  mount() {
    if (this.el) return;
    this.el = document.createElement("section");
    this.el.id = "pkh-turns";
    this.el.className = "hidden";
    this.el.setAttribute("aria-label", t("Turns.Aria"));
    const part = (tag, cls) => Object.assign(document.createElement(tag), { className: cls });
    this.leftEl = part("div", "side left");
    this.roundEl = part("div", "round");
    this.prevEl = part("div", "step prev");
    this.list = part("ol", "queue");
    this.nextEl = part("div", "step next");
    this.rightEl = part("div", "side right");
    this.el.append(this.leftEl, this.roundEl, this.prevEl, this.list, this.nextEl, this.rightEl);
    this.el.addEventListener("click", ev => this._onClick(ev));
    this.el.addEventListener("contextmenu", ev => this._onContext(ev));
    this.hovered = null;
    this.list.addEventListener("pointerover", ev => {
      const li = ev.target.closest?.("li.turn");
      this.hovered = swapCardHover(this.hovered, li ? cardToken(this.combat, li.dataset.id, li._members) : null, ev);
    });
    this.list.addEventListener("pointerleave", ev => { this.hovered = swapCardHover(this.hovered, null, ev); });
    // Expanded row: the wheel scrolls sideways.
    this.list.addEventListener("wheel", ev => {
      if (!this.expanded) return;
      const delta = Math.abs(ev.deltaY) > Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
      if (!delta) return;
      ev.preventDefault();
      this.list.scrollLeft += delta;
    }, { passive: false });
    document.body.appendChild(this.el);
    this.schedule();
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  get combat() {
    return game.combats?.viewed ?? game.combat ?? null;
  }

  _hide() {
    this.el?.classList.add("hidden");
  }

  _sizes() {
    const width = Number(setting("turnTrackerWidth", 70)) || 70;
    const aspect = Number(setting("turnTrackerAspect", 1.5)) || 1.5;
    return { width, aspect };
  }

  render() {
    if (!this.el) return;
    const combat = this.combat;
    if (!enabled() || !combat || !combat.turns?.length) return this._hide();

    const hideDefeated = setting("turnTrackerDefeated", "hide") === "hide";
    const active = combat.started ? combat.combatant : null;
    const include = c => c.visible && !(hideDefeated && lifeState(c) === "dead" && c !== active);
    const seq = turnSequence(combat.turns, { started: combat.started, turn: combat.turn, round: combat.round, include });
    if (!seq.length) return this._hide();

    if ((active?.id ?? null) !== this.activeId) {
      this.activeId = active?.id ?? null;
      this.activeSince = performance.now();
    }

    const { width, aspect } = this._sizes();
    this.el.style.setProperty("--pkh-turn-w", `${width}px`);
    this.el.style.setProperty("--pkh-turn-aspect", String(aspect));
    this.el.style.setProperty("--pkh-turn-top", `${Number(setting("turnTrackerTop", 10)) || 0}px`);
    this.el.classList.remove("hidden");
    this.el.classList.toggle("not-started", !combat.started);

    // Controls first: their width decides how many portraits fit.
    this.roundEl.innerHTML = combat.started
      ? `<em>${t("Turns.Round")}</em><b>${combat.round}</b>`
      : `<em>${t("Turns.Combat")}</em><b class="small">${t("Turns.Ready")}</b>`;
    this._renderControls(combat);

    // Up next: the first one after the active combatant who will really act.
    const later = combat.started ? seq.slice(1).filter(step => step.c) : [];
    const nextUp = (later.find(step => lifeState(step.c) !== "dead") ?? later[0])?.c ?? null;
    const grouping = setting("turnTrackerGroup", true) !== false;
    const steps = grouping
      ? groupSequence(seq, { keyOf: groupKey, keep: c => c === active || c === nextUp })
      : seq.map(step => (step.c ? { c: step.c, members: [step.c] } : step));

    const unit = width + GAP;
    const widthOf = step => (step.divider ? DIVIDER_WIDTH + GAP : step.c === active ? width * ACTIVE_SCALE + GAP : unit);
    const budget = this.expanded ? Infinity : this._budget(width);
    let { shown: visible, hidden: left } = windowSequence(steps, { budget, widthOf });
    // The "+n" chip needs room of its own.
    if (left.length) ({ shown: visible, hidden: left } = windowSequence(steps, { budget: budget - MORE_WIDTH, widthOf }));

    const before = null;

    const used = new Set();
    const fragment = document.createDocumentFragment();
    for (const step of visible) {
      if (step.divider) {
        // One node for the round marker, kept between redraws so it slides too.
        const li = this.dividerEl ??= Object.assign(document.createElement("li"), { className: "divider" });
        li.dataset.id = "divider";
        li.innerHTML = `<span>R${step.divider}</span>`;
        li.setAttribute("aria-label", t("Turns.RoundStart", { n: step.divider }));
        fragment.appendChild(li);
        continue;
      }
      const id = step.members.length > 1 ? `g:${step.c.id}` : step.c.id;
      used.add(id);
      const li = this.nodes.get(id) ?? this._createNode(id);
      this._updateNode(li, step, { active: step.c === active, upNext: step.c === nextUp, combat });
      fragment.appendChild(li);
    }
    if (left.length || this.expanded) fragment.appendChild(this._moreChip(left));
    for (const [id, li] of this.nodes) {
      if (!used.has(id)) { li.remove(); this.nodes.delete(id); }
    }
    this.list.replaceChildren(fragment);
    if (before) this._flip(before);
    this.el.classList.toggle("expanded", this.expanded);
    if (this.expanded) this.list.style.maxWidth = `${Math.max(width * 3, this._budget(width))}px`;
    else this.list.style.maxWidth = "";
    this._center();
  }

  /** Pixels available to portraits: the visible board, less the controls around the queue. */
  _budget(width) {
    const board = boardViewportRect().width || window.innerWidth || 1200;
    const parts = [this.leftEl, this.rightEl, this.roundEl, this.prevEl, this.nextEl];
    const chrome = parts.reduce((sum, el) => sum + (Number(el?.offsetWidth) || 0), 0) + parts.length * 8;
    return Math.max(width * ACTIVE_SCALE + width * 2, board * 0.9 - chrome);
  }

  _moreChip(hidden) {
    const li = this.moreEl ??= document.createElement("li");
    li.className = "more";
    li.dataset.act = "more";
    li.dataset.id = "more";
    if (this.expanded) {
      li.innerHTML = `<span><i class="fa-solid fa-angles-left"></i></span>`;
      li.dataset.tooltip = t("Turns.Collapse");
      li.setAttribute("aria-label", t("Turns.Collapse"));
      return li;
    }
    const names = hidden.slice(0, 12).map(c => esc(nameOf(c)));
    if (hidden.length > 12) names.push(t("Turns.AndMore", { n: hidden.length - 12 }));
    li.innerHTML = `<span>+${hidden.length}</span>`;
    li.dataset.tooltip = `<b>${t("Turns.MoreCount", { n: hidden.length })}</b><br>${names.join("<br>")}<br><em>${t("Turns.MoreHelp")}</em>`;
    li.setAttribute("aria-label", t("Turns.MoreAria", { n: hidden.length }));
    return li;
  }

  /* smooth reordering (FLIP) */

  _canAnimate() {
    if (!this.el || this.el.classList.contains("hidden")) return false;
    if (typeof this.list?.getBoundingClientRect !== "function" || typeof Element === "undefined" || !Element.prototype.animate) return false;
    try { return !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch (_) { return true; }
  }

  /** Where every node sits now (left edge and width), keyed by its id. */
  _positions() {
    const map = new Map();
    for (const li of this.list.children) {
      const id = li.dataset?.id;
      if (!id) continue;
      const r = li.getBoundingClientRect();
      if (r.width) map.set(id, { left: r.left, top: r.top, width: r.width, height: r.height, node: li });
    }
    return map;
  }

  _flip() {}

  /** Centre on the visible board, not the window, so an open sidebar does not push it off-centre. */
  _center() {
    if (!this.el || this.el.classList.contains("hidden")) return;
    const r = boardViewportRect();
    this.el.style.left = `${Math.round(r.left + r.width / 2)}px`;
  }

  _createNode(id) {
    const li = document.createElement("li");
    li.className = "turn";
    li.dataset.id = id;
    const frame = Object.assign(document.createElement("div"), { className: "frame" });
    const img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    li._init = Object.assign(document.createElement("span"), { className: "init" });
    li._count = Object.assign(document.createElement("span"), { className: "count" });
    li._end = Object.assign(document.createElement("span"), { className: "end-hint" });
    li._end.innerHTML = `<i class="fa-solid fa-forward-step"></i><b>${t("Turns.EndTurn")}</b>`;
    frame.append(img, li._init, li._count, li._end);
    li._img = img;
    li._name = Object.assign(document.createElement("span"), { className: "name" });
    li._rec = Object.assign(document.createElement("button"), { type: "button", className: "rec", hidden: true });
    li._rec.dataset.act = "recovery";
    li._rec.innerHTML = `<i class="fa-solid fa-heart-pulse"></i>`;
    frame.append(li._rec);
    li.append(frame, li._name);
    this.nodes.set(id, li);
    return li;
  }

  /** Players end their own turn from their portrait. The GM keeps click-to-look and uses the arrows. */
  _canEnd(c, combat) {
    return !!(combat?.started && c && c === combat.combatant && c.isOwner && !game.user.isGM);
  }

  _updateNode(li, step, { active, upNext, combat }) {
    const c = step.c;
    const members = step.members ?? [c];
    const img = li._img;
    const src = portraitOf(c);
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);

    const name = nameOf(c);
    const init = initiativeText(c.initiative);
    const disposition = DISPOSITION[String(c.token?.disposition ?? 0)] ?? "neutral";
    const canEnd = active && this._canEnd(c, combat);
    const life = lifeState(c);
    li.className = ["turn", disposition,
      active ? "active" : "", upNext ? "next" : "", members.length > 1 ? "group" : "",
      life === "dead" ? "defeated" : "", life === "down" ? "down" : "", c.hidden ? "hidden-combatant" : "",
      c.isOwner ? "mine" : "", canEnd ? "can-end" : "", init ? "" : "no-init"].filter(Boolean).join(" ");

    let tip;
    if (members.length > 1) {
      const lines = members.map(m => `${esc(nameOf(m))}${initiativeText(m.initiative) ? ` · ${initiativeText(m.initiative)}` : ""}`);
      tip = `<b>${esc(name)} ×${members.length}</b><br>${lines.join("<br>")}<br><em>${t("Turns.GroupHelp")}</em>`;
    } else {
      tip = `${esc(name)}${init ? ` · ${t("Turns.Initiative", { n: init })}` : ""}${life === "dead" ? ` · ${t("Turns.Dead")}` : life === "down" ? ` · ${t("Turns.Down")}` : ""}`;
      if (canEnd) tip += `<br><em>${t("Turns.EndHelp")}</em>`;
      if (game.user.isGM) tip += `<br><em>${t("Turns.GmHelp")}</em>`;
    }
    li.dataset.tooltip = tip;
    li.setAttribute("aria-label", tip.replace(/<br>/g, ", ").replace(/<[^>]+>/g, ""));

    const initEl = li._init;
    if (init) initEl.textContent = init;
    else initEl.innerHTML = c.isOwner ? `<i class="fa-solid fa-dice-d20" data-act="roll-one"></i>` : "–";
    li._count.textContent = members.length > 1 ? `×${members.length}` : "";
    li._name.textContent = name;   // shown only on hover (see CSS)
    li._members = members.map(m => m.id);
    const dying = members.length > 1 ? 0 : Number(c.actor?.attributes?.dying?.value ?? 0);
    const rec = dying > 0 && c.actor.isOwner && typeof c.actor.rollRecovery === "function";
    li._rec.hidden = !rec;
    if (rec) { li._rec.dataset.tooltip = t("Turns.Recovery", { n: dying }); li._rec.setAttribute("aria-label", t("Turns.Recovery", { n: dying })); }
  }

  _renderControls(combat) {
    const btn = (act, icon, tip) => `<button type="button" data-act="${act}" data-tooltip="${tip}" aria-label="${tip}"><i class="fa-solid ${icon}"></i></button>`;
    const gm = game.user.isGM;
    const mine = combat.started && combat.combatant?.isOwner;

    // Previous turn sits left of the portraits, next turn right of them.
    this.prevEl.innerHTML = gm && combat.started ? btn("prev", "fa-chevron-left", t("Turns.Prev")) : "";
    this.nextEl.innerHTML = combat.started && (gm || mine)
      ? btn(gm ? "next" : "end-turn", "fa-chevron-right", t(gm ? "Turns.Next" : "Turns.EndMine"))
      : "";

    if (gm) {
      // Initiative is rolled before the fight; once it has started these only get in the way.
      this.leftEl.innerHTML = combat.started ? ""
        : btn("roll-all", "fa-users", t("Turns.RollAll")) + btn("roll-npc", "fa-user-gear", t("Turns.RollNpc")) + btn("start", "fa-play", t("Turns.Start"));
      // 전투 경험치 (xp.mjs, reached through the API so this file stays system-free): only when the house rule is on.
      const xp = setting("xpTracker", false) === true ? btn("xp", "fa-star", t("Turns.Xp")) : "";
      this.rightEl.innerHTML = xp + btn("end", "fa-flag-checkered", t("Turns.End"));
      return;
    }
    const unrolled = combat.combatants.some(c => c.isOwner && (c.initiative === null || c.initiative === undefined));
    this.leftEl.innerHTML = unrolled ? btn("roll-mine", "fa-dice-d20", t("Turns.RollMine")) : "";
    this.rightEl.innerHTML = "";
  }

  _endTurn(combat) {
    if (!this._canEnd(combat.combatant, combat)) return null;
    if (performance.now() - this.activeSince < END_TURN_GUARD_MS) return null;
    this.activeSince = performance.now();   // one click, one turn
    return this._step(combat, "nextTurn");
  }

  /** Move the turn once: a click that lands while a change is on its way, or right after the turn moved on its own (a creature dying, another module), would move it twice. */
  async _step(combat, how) {
    if (this._stepping) return null;
    if (performance.now() - (this.turnChangedAt ?? 0) < END_TURN_GUARD_MS) return null;
    this._stepping = true;
    try { return await combat[how](); } finally { this._stepping = false; this.turnChangedAt = performance.now(); }
  }

  async _onClick(ev) {
    const combat = this.combat;
    if (!combat) return;
    const act = ev.target.closest("[data-act]")?.dataset.act;
    const li = ev.target.closest("li.turn");
    const id = li?.dataset.id ?? "";
    const c = li ? combat.combatants.get(id.replace(/^g:/, "")) : null;

    switch (act) {
      case "roll-one": return c?.isOwner ? combat.rollInitiative([c.id]) : null;
      case "recovery": return c?.actor?.isOwner ? c.actor.rollRecovery(ev) : null;
      // No roll dialog: PF2e passes skipDialog on to each actor's initiative roll.
      case "roll-all": return game.user.isGM ? combat.rollAll({ skipDialog: true }) : null;
      case "roll-npc": return game.user.isGM ? combat.rollNPC({ skipDialog: true }) : null;
      case "roll-mine": {
        const ids = combat.combatants.filter(x => x.isOwner && (x.initiative === null || x.initiative === undefined)).map(x => x.id);
        return ids.length ? combat.rollInitiative(ids) : null;
      }
      case "start": return game.user.isGM ? combat.startCombat() : null;
      case "prev": return game.user.isGM ? this._step(combat, "previousTurn") : null;
      case "next": return game.user.isGM ? this._step(combat, "nextTurn") : null;
      case "end-turn": return this._endTurn(combat);
      case "end": return game.user.isGM ? combat.endCombat() : null;
      case "xp": return game.user.isGM ? game.pf2eKrHud?.xp?.() ?? null : null;
      case "more": {
        this.expanded = !this.expanded;
        this.render();
        if (!this.expanded) this.list.scrollLeft = 0;
        return null;
      }
    }
    if (!c) return null;

    // Your own portrait on your own turn: end the turn (Shift+click just looks).
    if (li.classList.contains("active") && this._canEnd(c, combat) && !ev.shiftKey) return this._endTurn(combat);

    // A folded group: each click moves on to the next creature in it.
    let target = c;
    if (id.startsWith("g:") && li._members?.length) {
      const n = this.groupCursor.get(id) ?? 0;
      target = combat.combatants.get(li._members[n % li._members.length]) ?? c;
      this.groupCursor.set(id, n + 1);
    }

    // Otherwise: look at that token (in the tactics view too; Ctrl+click, GM: everyone's view), and pick it up if it is yours.
    const token = target?.token?.object;
    if (!token || !token.visible) return null;
    const everyone = (ev.ctrlKey || ev.metaKey) && game.user.isGM;
    const dio = game.modules.get("rutz-diorama");
    if (everyone || (dio?.active && dio.api?.isOpen)) lookAtToken(token, { everyone });
    else canvas.animatePan?.({ x: token.center.x, y: token.center.y, duration: 250 });
    if (token.isOwner && !ev.shiftKey) token.control({ releaseOthers: true });
    return null;
  }

  /** GM: right-click opens the initiative editor for that combatant. */
  async _onContext(ev) {
    const li = ev.target.closest("li.turn");
    if (!li || !game.user.isGM) return;
    ev.preventDefault();
    const combat = this.combat;
    const c = combat?.combatants.get(String(li.dataset.id).replace(/^g:/, ""));
    if (c) openInitiativeEditor(combat, c, li);
  }
}

/*
 * Initiative editor (right-click a portrait)
 * Type a number (one decimal is fine: 18.5 goes between 19 and 18), nudge with +-1 / +-0.1, or put the combatant right after whoever is acting. The current turn stays with the same combatant when the order changes.
 */

const round1 = v => Math.round(Number(v) * 10) / 10;

export function openInitiativeEditor(combat, c, anchor) {
  document.getElementById("pkh-init-pop")?.remove();
  const pop = document.createElement("section");
  pop.id = "pkh-init-pop";
  const active = combat.started ? combat.combatant : null;
  const after = active && active !== c ? initiativeAfter(combat.turns, active, c) : null;
  const current = Number.isFinite(Number(c.initiative)) ? Number(c.initiative) : "";
  pop.innerHTML = `
    <header><img src="${esc(portraitOf(c))}" alt=""><strong>${esc(c.name)}</strong></header>
    <div class="row value">
      <button type="button" data-d="-1">−1</button><button type="button" data-d="-0.1">−0.1</button>
      <input type="number" step="0.1" value="${current}" aria-label="${esc(t("Turns.Edit.Initiative"))}">
      <button type="button" data-d="0.1">+0.1</button><button type="button" data-d="1">+1</button>
    </div>
    ${after !== null ? `<button type="button" class="wide" data-act="after" data-value="${after}">
      <i class="fa-solid fa-arrow-turn-down"></i> ${t("Turns.Edit.After", { name: esc(active.name) })}</button>` : ""}
    <div class="row">
      <button type="button" data-act="defeated">${t(lifeState(c) === "dead" ? "Turns.Edit.Undefeat" : "Turns.Edit.Defeat")}</button>
      <button type="button" data-act="hidden">${t(c.hidden ? "Turns.Edit.Show" : "Turns.Edit.Hide")}</button>
    </div>
    <div class="row end"><button type="button" data-act="close">${t("Common.Close")}</button><button type="button" class="primary" data-act="apply">${t("Common.Apply")}</button></div>`;
  document.body.appendChild(pop);

  const box = anchor.getBoundingClientRect();
  pop.style.left = `${Math.round(Math.min(window.innerWidth - pop.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - pop.offsetWidth / 2)))}px`;
  pop.style.top = `${Math.round(Math.min(window.innerHeight - pop.offsetHeight - 8, box.bottom + 8))}px`;
  const input = pop.querySelector("input");
  input.focus();
  input.select();

  const close = () => {
    pop.remove();
    document.removeEventListener("pointerdown", outside, true);
  };
  const outside = e => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);

  const apply = async (value, exact = false) => {
    const v = exact ? Number(value) : round1(value);
    if (!Number.isFinite(v)) return ui.notifications.warn(t("Turns.Edit.NeedNumber"));
    close();
    await combat.setInitiative(c.id, v);
  };

  pop.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); apply(input.value); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  });
  pop.addEventListener("click", async e => {
    const nudge = e.target.closest("[data-d]")?.dataset.d;
    if (nudge) {
      input.value = round1((Number(input.value) || 0) + Number(nudge));
      return input.focus();
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "apply") return apply(input.value);
    if (act === "after") return apply(e.target.closest("[data-act]").dataset.value, true);
    if (act === "close") return close();
    if (act === "hidden") { close(); return c.update({ hidden: !c.hidden }); }
    if (act === "defeated") {
      close();
      if (typeof ui.combat?._onToggleDefeatedStatus === "function") return ui.combat._onToggleDefeatedStatus(c);
      const defeated = !c.isDefeated;
      await c.update({ defeated });
      const status = CONFIG.specialStatusEffects?.DEFEATED;
      if (status) await c.actor?.toggleStatusEffect?.(status, { overlay: true, active: defeated });
    }
  });
}

export function registerTurnTrackerSettings() {
  const redraw = () => game.pf2eKrHud?.turns?.schedule();
  game.settings.register(MODULE_ID, "turnMarker", {
    name: "PKH.Settings.turnMarker.Name",
    hint: "PKH.Settings.turnMarker.Hint",
    scope: "client", config: true, type: Boolean, default: true, onChange: () => game.pf2eKrHud?.turnMarker?.refresh()
  });
  game.settings.register(MODULE_ID, "turnTracker", {
    name: "PKH.Settings.turnTracker.Name",
    hint: "PKH.Settings.turnTracker.Hint",
    scope: "client", config: true, type: Boolean, default: true, onChange: redraw
  });
  game.settings.register(MODULE_ID, "turnTrackerDefeated", {
    name: "PKH.Settings.turnTrackerDefeated.Name",
    hint: "PKH.Settings.turnTrackerDefeated.Hint",
    scope: "world", config: true, type: String, default: "hide",
    choices: { hide: "PKH.Settings.turnTrackerDefeated.Choices.hide", grey: "PKH.Settings.turnTrackerDefeated.Choices.grey" }, onChange: redraw
  });
  game.settings.register(MODULE_ID, "turnTrackerWidth", {
    name: "PKH.Settings.turnTrackerWidth.Name",
    hint: "PKH.Settings.turnTrackerWidth.Hint",
    scope: "client", config: true, type: Number, default: 70, range: { min: 40, max: 150, step: 2 }, onChange: redraw
  });
  game.settings.register(MODULE_ID, "turnTrackerAspect", {
    name: "PKH.Settings.turnTrackerAspect.Name",
    scope: "client", config: true, type: Number, default: 1.5,
    choices: {
      1: "PKH.Settings.turnTrackerAspect.Choices.Square", 1.25: "PKH.Settings.turnTrackerAspect.Choices.Slight",
      1.5: "PKH.Settings.turnTrackerAspect.Choices.Portrait", 2: "PKH.Settings.turnTrackerAspect.Choices.Tall"
    }, onChange: redraw
  });
  game.settings.register(MODULE_ID, "turnTrackerGroup", {
    name: "PKH.Settings.turnTrackerGroup.Name",
    hint: "PKH.Settings.turnTrackerGroup.Hint",
    scope: "client", config: true, type: Boolean, default: true, onChange: redraw
  });
  game.settings.register(MODULE_ID, "turnSkipDead", {
    name: "PKH.Settings.turnSkipDead.Name",
    hint: "PKH.Settings.turnSkipDead.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "turnTrackerTop", {
    name: "PKH.Settings.turnTrackerTop.Name",
    hint: "PKH.Settings.turnTrackerTop.Hint",
    scope: "client", config: true, type: Number, default: 10, range: { min: 0, max: 200, step: 2 }, onChange: redraw
  });
}

export function initTurnTracker() {
  const tracker = new TurnTracker();
  tracker.mount();
  game.pf2eKrHud = { ...(game.pf2eKrHud ?? {}), turns: tracker };

  // Turn marker on the canvas: gold ring under the active combatant, green under the next. Rutz Diorama carries the same marker and pauses it while its 3D view is open.
  if (game.modules.get("combatbooster")?.active) {
    console.log(`${MODULE_ID} | Combat Booster is active; the turn marker stays off.`);
  } else {
    const marker = new TurnMarker2D({
      owner: MODULE_ID,
      enabled: () => setting("turnMarker", true) !== false,
      // dead NPCs get their turn passed on automatically, so they aren't "next" either
      skip: c => setting("turnSkipDead", true) !== false && !c.hasPlayerOwner && lifeState(c) === "dead"
    });
    if (marker.start()) game.pf2eKrHud = { ...(game.pf2eKrHud ?? {}), turnMarker: marker };
  }

  const redraw = () => tracker.schedule();
  Hooks.on("updateCombat", (combat, changed) => {
    if ("turn" in changed || "round" in changed) tracker.turnChangedAt = performance.now();
  });
  // A creature that is already dead (0 HP / dead) gets no turn: pass it on once, on the GM's side.
  Hooks.on("updateCombat", (combat, changed) => {
    if (!("turn" in changed || "round" in changed) || setting("turnSkipDead", true) === false) return;
    if (!game.users.activeGM?.isSelf || !combat.started || combat !== game.combat) return;
    const c = combat.combatant;
    if (!c || c.hasPlayerOwner || lifeState(c) !== "dead") return;
    if (!combat.turns.some(x => x !== c && lifeState(x) !== "dead")) return;       // nobody left to act
    const key = `${combat.round}.${combat.turn}`;
    if (tracker._skipped === key) return;
    tracker._skipped = key;
    setTimeout(() => { if (combat.combatant === c && combat.started) combat.nextTurn(); }, 350);
  });
  for (const hook of ["createCombat", "updateCombat", "deleteCombat", "combatStart", "combatTurn", "combatRound",
    "createCombatant", "updateCombatant", "deleteCombatant", "canvasReady"]) {
    Hooks.on(hook, redraw);
  }
  // The number of portraits that fit depends on the board width.
  let resizeTimer = 0;
  const refit = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 120); };
  Hooks.on("collapseSidebar", () => setTimeout(redraw, 250));
  window.addEventListener("resize", refit);

  // HP and conditions decide alive / down / dead.
  const inCombat = actor => !!actor && !!tracker.combat?.combatants.some(c => c.actor === actor || c.actorId === actor.id);
  Hooks.on("updateActor", (actor, changes) => {
    if (healthChanged(changes) || "img" in changes) { if (inCombat(actor)) redraw(); }
  });
  for (const hook of ["createItem", "deleteItem", "createActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, doc => { if (inCombat(doc.parent)) redraw(); });
  }
  Hooks.on("updateItem", item => { if (item.slug === "dying" && inCombat(item.parent)) redraw(); });

  // Healed back above 0 HP: the dead mark comes off (GM side). PF2e means to do this itself, but healing through its
  // damage buttons starts two clean-ups at once that each flip the "dead" status, so it often ends up back on.
  const lastHp = new Map();
  Hooks.on("updateActor", (actor, changes, options) => {
    if (!healthChanged(changes)) return;
    const now = hpValue(actor), was = lastHp.get(actor.uuid);
    lastHp.set(actor.uuid, now);
    if (!game.users.activeGM?.isSelf || !tracker.combat || !(now > 0)) return;
    if (!((was !== undefined && was !== null && was <= 0) || Number(options?.damageTaken) < 0)) return;
    // after both of PF2e's clean-ups have run; the second pass catches a late one
    for (const ms of [700, 2000]) setTimeout(() => reviveHealed(actor, tracker.combat).catch(e => console.warn(`${MODULE_ID} | revive`, e)), ms);
  });

  // Token changes matter only for what the strip shows: image, name, visibility, side.
  Hooks.on("updateToken", (token, changes) => {
    if (!tracker.combat?.combatants.some(c => c.tokenId === token.id)) return;
    if (["texture", "name", "hidden", "disposition", "displayName"].some(k => k in changes)) redraw();
  });
  if (carouselActive()) console.log(`${MODULE_ID} | Carousel Combat Tracker is active; the built-in turn tracker stays hidden.`);
}
