/**
 * rutz-reroll.mjs — shared by Rutz's modules (the same bytes in each: scripts/rutz-reroll.mjs).
 *
 * Lets a module accept a reroll of a check that it rolled and has already acted on.
 *
 * PF2e (and sf2e): the system rerolls a check from its chat message — the context menu's "Reroll using a Hero Point", a Mythic Point, the GM's
 * plain rerolls, or game.pf2e.Check.rerollFromMessage. It deletes that message and posts a new one whose flags.pf2e.context is the old context
 * with isReroll = true (pf2e 7.9: src/module/system/check/check.ts). Only the system's own flags are carried over, so a module marks its check
 * with a ROLL OPTION — extraRollOptions: [rerollTag(MID, id)] — and finds its record again in context.options of the new message.
 * A check can be rerolled once: the system refuses to reroll a reroll.
 *
 * D&D 5e: Heroic Inspiration (system.attributes.inspiration, a boolean). The system has no reroll of its own, so the module shows a button,
 * spends the inspiration with spendInspiration() and rolls its check again.
 */

export const REROLL_VERSION = "20261213a";
const PREFIX = "rutz-reroll";
const DEGREES = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

/** The roll option that carries a module's record id through a reroll. */
export const rerollTag = (mid, id) => `${PREFIX}:${mid}:${id}`;

/** A fresh record id (letters and digits only: it travels as part of a roll option). */
export const newRerollId = () => String(globalThis.foundry?.utils?.randomID?.(10) ?? Math.random().toString(36).slice(2, 12)).replace(/[^A-Za-z0-9]/g, "x");

const contextOf = (message) => message?.flags?.[game.system?.id]?.context ?? message?.flags?.pf2e?.context ?? null;

/**
 * What a chat message says about a reroll of one of this module's checks, or null when it is not one.
 * → { id, degree (0-3 | null), total, dc (number | null), resource ("hero-points" | "mythic-points" | null), actor, message }
 * degree and total are those of the roll that was KEPT (the new one, unless the GM chose "keep the higher/lower" and the old one won).
 */
export function readReroll(mid, message) {
  const ctx = contextOf(message);
  if (!ctx?.isReroll || !Array.isArray(ctx.options)) return null;
  const head = `${PREFIX}:${mid}:`;
  const tag = ctx.options.find((o) => typeof o === "string" && o.startsWith(head));
  if (!tag) return null;
  const roll = message.rolls?.[0] ?? null;
  const d = roll?.options?.degreeOfSuccess ?? roll?.degreeOfSuccess ?? DEGREES[ctx.outcome];
  const spent = ctx.options.find((o) => typeof o === "string" && o.startsWith("check:reroll:"));
  return {
    id: tag.slice(head.length),
    degree: Number.isInteger(d) ? d : null,
    total: roll ? Number(roll.total) : null,
    dc: Number.isFinite(Number(ctx.dc?.value)) && ctx.dc?.value != null ? Number(ctx.dc.value) : null,
    resource: spent ? spent.slice("check:reroll:".length) : null,
    actor: message.actor ?? message.speakerActor ?? null,
    message
  };
}

/**
 * Calls onReroll(info) — info as readReroll gives it — once for every rerolled check of this module, on ONE client:
 *   who "gm"     the active GM's (world changes a player may not make). No GM connected: onNoGM(info) runs on the client that rerolled, if given.
 *   who "author" the client that rerolled (changes to the roller's own actor; the GM's, when the GM rerolls it).
 * Set it once, at init. → a function that stops watching.
 */
export function watchRerolls(mid, onReroll, { who = "gm", onNoGM = null } = {}) {
  const run = (fn, info) => Promise.resolve().then(() => fn(info)).catch((e) => console.error(`${mid} | reroll`, e));
  const hook = Hooks.on("createChatMessage", (message) => {
    const info = readReroll(mid, message);
    if (!info) return;
    if (who === "author") { if (message.isAuthor) run(onReroll, info); return; }
    const gm = game.users?.activeGM ?? null;
    if (gm?.isSelf) run(onReroll, info);
    else if (!gm && message.isAuthor && onNoGM) run(onNoGM, info);
  });
  return () => Hooks.off("createChatMessage", hook);
}

/** The means this actor has to reroll right now → { kind: "hero-points", value } | { kind: "inspiration" } | null */
export function rerollMeans(actor) {
  const sys = game.system?.id;
  if (sys === "pf2e" || sys === "sf2e") {
    const n = Number(actor?.system?.resources?.heroPoints?.value ?? 0);
    return actor?.type === "character" && n > 0 ? { kind: "hero-points", value: n } : null;
  }
  if (sys === "dnd5e") return actor?.system?.attributes?.inspiration === true ? { kind: "inspiration" } : null;
  return null;
}

/** The check message that carries this record's tag (the newest one), or null — what a module's own button hands to systemReroll(). */
export function messageOfTag(mid, id) {
  const tag = rerollTag(mid, id);
  const list = game.messages?.contents ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const options = contextOf(list[i])?.options;
    if (Array.isArray(options) && options.includes(tag)) return list[i];
  }
  return null;
}

/** Whether this user could have the system reroll that message now (theirs or the GM's, and not a reroll already). */
export function canSystemReroll(message) {
  const Check = game.pf2e?.Check ?? game.sf2e?.Check;
  if (!message || typeof Check?.rerollFromMessage !== "function") return false;
  if (!(message.isAuthor || game.user?.isGM)) return false;
  return !contextOf(message)?.isReroll;
}

/**
 * PF2e: the system's own reroll of a check message, by default with a Hero Point (it spends the point, rerolls with the same modifiers and
 * replaces the message; watchRerolls then sees the new one — nothing else to do here). → true when the system rerolled.
 * (pf2e 7.x takes { resource, keep }; older releases took { heroPoint } — both are passed.)
 */
export async function systemReroll(message, { resource = "hero-points", keep = "new" } = {}) {
  if (!canSystemReroll(message)) return false;
  const Check = game.pf2e?.Check ?? game.sf2e?.Check;
  let made = false;
  const hooks = ["pf2e.reroll", "sf2e.reroll"].map((name) => [name, Hooks.on(name, () => { made = true; })]);
  try { await Check.rerollFromMessage(message, { resource, heroPoint: resource === "hero-points", keep }); }
  finally { for (const [name, id] of hooks) Hooks.off(name, id); }
  return made;
}

/** D&D 5e: spends the actor's Heroic Inspiration → true when it had it and it is spent now (the caller then rolls its check again). */
export async function spendInspiration(actor) {
  if (game.system?.id !== "dnd5e" || actor?.system?.attributes?.inspiration !== true) return false;
  try { await actor.update({ "system.attributes.inspiration": false }); } catch (_) { return false; }
  return true;
}
