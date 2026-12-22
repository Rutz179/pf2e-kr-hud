import { MODULE_ID, SimpleWindow, displayName, esc, localizeMaybe, t } from "./shared.mjs";
import { LEVEL_DC } from "./gm-tools.mjs";
import { partyPcs } from "./xp.mjs";
import { canSystemReroll, messageOfTag, rerollMeans, rerollTag, systemReroll, watchRerolls } from "./rutz-reroll.mjs";

/*
 * 파티 굴림 (group challenge)
 * - The GM picks the skills, a DC and the participants; one public card with a roll button per skill goes to chat.
 * - Each participant rolls once with their own character. Points: critical success +2, success +1, failure 0, critical failure -1.
 * - When the total reaches the target (default: half the participants, rounded up) the challenge is overcome and the buttons go: 완전 성공 if every roll was a success or better, else 일반 성공. If everyone rolled (or the GM pressed 끝내기) short of the target: 실패 (total >= 0) or 대실패 (total < 0).
 * - The roll is a normal PF2e check on the roller's screen (modifier dialog, rule elements, fortune/misfortune …) but posts no roll card of its own
 *   (Statistic#roll { createMessage: false }), so the group card is not pushed up the log. Its degree and what was rolled (total, die, modifiers,
 *   formula) go to the active GM over the module socket, who checks them, writes them into the message (flags.<module>.group) and redraws the card.
 *   Clicking a row shows what was rolled; right-click (long press, or the button in the opened row) rerolls it with a Hero Point, in place, once.
 */

const FLAG = "group";
const SOCKET = `module.${MODULE_ID}`;
export const TIERS = ["full", "success", "failure", "critFailure"];
// By PF2e's degree of success: 0 critical failure … 3 critical success.
const POINTS = [-1, 0, 1, 2];
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
// Quick DC buttons next to the party level's DC (labels: Request.Adjust.*).
const ADJUST = [["Easy", -2], ["Hard", 2], ["VeryHard", 5]];

const isActiveGM = () => !!game.users.activeGM?.isSelf;
const dataOf = message => message?.flags?.[MODULE_ID]?.[FLAG] ?? null;
const clone = data => foundry.utils.deepClone(data);

/* pure helpers (tested in node) */

/** Points for one roll's degree of success (0…3); anything else counts 0. */
export function points(degree) {
  return Number.isInteger(degree) ? POINTS[degree] ?? 0 : 0;
}

/** Default target: half the participants, rounded up (at least 1). */
export function targetFor(n) {
  return Math.max(1, Math.ceil((Number(n) || 0) / 2));
}

export function totalOf(rolls) {
  return (rolls ?? []).reduce((sum, r) => sum + (Number(r?.points) || 0), 0);
}

/**
 * The outcome, or null while the challenge is still open.
 * `finished`: everyone has rolled or the GM ended it. Reaching the target wins at once.
 */
export function tierOf({ rolls = [], target = 1, finished = false } = {}) {
  const total = totalOf(rolls);
  if (total >= target) return { tier: rolls.every(r => r.degree >= 2) ? "full" : "success", total };
  if (!finished) return null;
  return { tier: total >= 0 ? "failure" : "critFailure", total };
}

/** What the card shows: total, target, bar width, who still has to roll, the outcome. */
export function summary(data) {
  const rolls = data?.rolls ?? [];
  const total = totalOf(rolls);
  const target = Math.max(1, Number(data?.target) || 1);
  const rolled = new Set(rolls.map(r => r.id));
  return {
    total, target,
    pct: Math.min(100, Math.max(0, total / target * 100)),
    waiting: (data?.ids ?? []).filter(id => !rolled.has(id)),
    outcome: data?.done ?? null
  };
}

/*
 * What was rolled, kept on the row (row.res): { total, nat (the d20 as rolled, or null), formula, mods: [{ label, value }], hide (PF2e
 * shows the modifier breakdown to the GM only), rr (false: this roll may not be rerolled), adj (PF2e's degree adjustments of this
 * check, for a reroll), roll (the CheckRoll's JSON, cloned for a reroll) }. It travels from the roller's screen, so it is cleaned here.
 */
const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const fits = (value, max) => { try { const s = JSON.stringify(value); return s && s.length <= max ? JSON.parse(s) : null; } catch (_) { return null; } };

/** A row's roll result, cleaned and size-capped; null when it has no total. */
export function cleanResult(res) {
  if (!res || typeof res !== "object") return null;
  const total = num(res.total);
  if (total === null) return null;
  const out = { total, nat: num(res.nat), formula: String(res.formula ?? "").slice(0, 80) };
  out.mods = (Array.isArray(res.mods) ? res.mods : []).slice(0, 24)
    .map(m => ({ label: String(m?.label ?? "").trim().slice(0, 60), value: num(m?.value) ?? 0 }))
    .filter(m => m.label);
  if (res.hide) out.hide = true;
  if (res.rr === false) out.rr = false;
  const adj = res.adj && typeof res.adj === "object" && Object.keys(res.adj).length ? fits(res.adj, 2000) : null;
  if (adj) out.adj = adj;
  const roll = res.roll && typeof res.roll === "object" ? fits(res.roll, 12000) : null;
  if (roll) out.roll = roll;
  return out;
}

const DEGREE_KEYS = ["criticalFailure", "failure", "success", "criticalSuccess"];
/**
 * PF2e's degree of success (src/module/system/degree-of-success.ts, the same in 7.x and 8.x): ±10 for a critical, a natural 20 / 1 moves it one
 * step, then the first adjustment that applies (adj, as PF2e stored it for the check: { all | <degree>: { label, amount } }). → 0…3, or null.
 */
export function degreeOf({ total, nat = null, dc, adj = null } = {}) {
  const t = num(total), d = num(dc);
  if (t === null || d === null) return null;
  const step = (deg, amount) => (typeof amount === "string" ? Math.max(0, DEGREE_KEYS.indexOf(amount)) : Math.min(3, Math.max(0, deg + amount)));
  const byDie = deg => (nat === 20 ? step(deg, 1) : nat === 1 ? step(deg, -1) : deg);
  const degree = byDie(t - d >= 10 ? 3 : d - t >= 10 ? 0 : t >= d ? 2 : 1);
  for (const outcome of ["all", ...DEGREE_KEYS]) {
    const { label, amount } = adj?.[outcome] ?? {};
    if (!amount || !label) continue;
    if ((degree === 3 && amount === 1) || (degree === 0 && amount === -1)) continue;
    if (outcome === "all" || DEGREE_KEYS.indexOf(outcome) === degree) return step(degree, amount);
  }
  return degree;
}

/** Whether this row can still be rerolled in place (a Hero Point, once; not a fortune/misfortune roll). */
export function canRerollRow(row) {
  return !!row && !row.rerolled && !!row.res?.roll && row.res.rr !== false;
}

/** The data with this roll added (and the outcome if it ends it); null when the roll doesn't count. */
export function recordRoll(data, { id, name, skill, degree, res = null } = {}) {
  if (!data || data.done) return null;
  if (!data.ids?.includes(id) || (data.rolls ?? []).some(r => r.id === id)) return null;
  if (!data.skills?.includes(skill) || !Number.isInteger(degree) || degree < 0 || degree > 3) return null;
  const next = clone(data);
  const kept = cleanResult(res);
  next.rolls = [...(next.rolls ?? []), { id, name: String(name ?? ""), skill, degree, points: points(degree), ...(kept ? { res: kept } : {}) }];
  next.done = tierOf({ rolls: next.rolls, target: next.target, finished: next.rolls.length >= next.ids.length });
  return next;
}

/**
 * The data with this character's roll replaced by its reroll (a Hero Point, a GM's reroll; once per roll) and the outcome judged again;
 * null when it doesn't count. A check that was over is judged again too — the reroll usually comes right after the roll that ended it:
 * at the target → that outcome; everyone has rolled, or the GM had ended it → failed by the total;
 * otherwise (it had won early and no longer does) it is open again for those who have not rolled.
 * `res`: what the reroll rolled (a reroll made from the card); the first result is kept as `first` for the row's details.
 */
export function rerollRoll(data, { id, degree, by = true, res = null } = {}) {
  if (!data || !Number.isInteger(degree) || degree < 0 || degree > 3) return null;
  const i = (data.rolls ?? []).findIndex(r => r.id === id);
  if (i < 0 || data.rolls[i].rerolled) return null;
  const next = clone(data);
  const old = next.rolls[i];
  const kept = cleanResult(res);
  next.rolls[i] = { ...old, degree, points: points(degree), rerolled: by };
  if (kept) {
    next.rolls[i].res = kept;
    next.rolls[i].first = { degree: old.degree, total: old.res?.total ?? null, nat: old.res?.nat ?? null };
  }
  const all = next.rolls.length >= (next.ids ?? []).length;
  const target = Math.max(1, Number(data.target) || 1);
  const endedByGm = !!data.done && (data.rolls ?? []).length < (data.ids ?? []).length && totalOf(data.rolls) < target;   // over without the target and without everyone: the GM's 끝내기
  next.done = tierOf({ rolls: next.rolls, target: next.target, finished: all || endedByGm });
  return next;
}

/** The GM's 끝내기: failed (or badly) by the total, unless it was already over. */
export function endCheck(data) {
  if (!data || data.done) return null;
  const next = clone(data);
  next.done = tierOf({ rolls: next.rolls ?? [], target: next.target, finished: true });
  return next;
}

/** Rounded average level of these characters (0…25), or null. */
export function partyLevelOf(actors) {
  const levels = (actors ?? []).map(a => Number(a?.level ?? a?.system?.details?.level?.value)).filter(n => Number.isFinite(n) && n >= 0);
  if (!levels.length) return null;
  return Math.min(LEVEL_DC.length - 1, Math.round(levels.reduce((a, b) => a + b, 0) / levels.length));
}

/* skills */

/** Perception, then PF2e's skills in the user's language. */
export function skillChoices() {
  const skills = Object.entries(globalThis.CONFIG?.PF2E?.skills ?? {})
    .map(([slug, v]) => ({ slug, label: localizeMaybe(v?.label ?? v) || slug }))
    .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
  return [{ slug: "perception", label: t("Hud.Perception") }, ...skills];
}

/** The Lores the given PCs have (PF2e keeps them on actor.skills with lore: true), once per slug, by name. */
export function loreChoices(actors) {
  const out = new Map();
  for (const a of actors ?? []) {
    for (const s of Object.values(a?.skills ?? {})) {
      if (!s?.lore || !s.slug || out.has(s.slug)) continue;
      out.set(s.slug, { slug: s.slug, label: String(localizeMaybe(s.label) || s.slug) });
    }
  }
  return [...out.values()].sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
}

function skillLabel(slug, list = skillChoices()) {
  return list.find(s => s.slug === slug)?.label ?? slug;
}

function statisticOf(actor, slug) {
  return actor?.getStatistic?.(slug) ?? actor?.skills?.[slug] ?? (slug === "perception" ? actor?.perception : null) ?? null;
}

/* the chat card */

function resultText(data, tier) {
  return String(data.texts?.[tier] ?? "").trim() || t(`Group.Text.${tier}`);
}

const pointsText = p => (p > 0 ? `+${p}` : p < 0 ? `−${-p}` : "0");

export function cardHtml(data) {
  const s = summary(data);
  const done = data.done;
  const list = skillChoices();
  const label = slug => data.labels?.[slug] ?? skillLabel(slug, list);
  // A row with what was rolled opens on a click (wireCard draws the details for each viewer: the DC only where it is shown).
  const rolls = (data.rolls ?? []).map(r => `<li class="d${r.degree}${r.res ? " has-res" : ""}" data-id="${esc(r.id)}">
      <span class="who">${r.res ? `<i class="fa-solid fa-caret-right pkh-gc-caret"></i>` : ""}${esc(r.name)}</span><span class="skill">${esc(label(r.skill))}</span>
      <span class="deg">${esc(t(`Group.Degree.${DEGREES[r.degree]}`))}${r.rerolled ? ` <i class="fa-solid fa-dice pkh-gc-re" data-tooltip="${esc(t(r.rerolled === "hero-points" ? "Group.RerolledHero" : "Group.Rerolled"))}"></i>` : ""}</span><b class="pts">${pointsText(r.points)}</b></li>`).join("");
  const names = s.waiting.map(id => displayName(game.actors?.get(id)?.name ?? "?"));
  const tail = done
    ? `<div class="pkh-gc-result ${done.tier}"><b>${esc(t(`Group.Tier.${done.tier}`))}</b><p>${esc(resultText(data, done.tier))}</p></div>`
    : `${names.length ? `<p class="pkh-gc-wait">${esc(t("Group.Wait", { names: names.join(" · ") }))}</p>` : ""}
      <div class="pkh-gc-buttons">${data.skills.map(slug => `<button type="button" data-gc="roll" data-skill="${esc(slug)}">
        <i class="fa-solid fa-dice-d20"></i> ${esc(label(slug))}</button>`).join("")}</div>`;
  return `<div class="pkh-gc ${done ? `done ${done.tier}` : "open"}">
    <header><i class="fa-solid fa-people-group"></i> <strong>${esc(data.title || t("Group.Title"))}</strong></header>
    <div class="pkh-gc-meta"><span>${esc(data.skills.map(label).join(" · "))}</span>
      <span class="dc">${data.showDc ? `DC ${Number(data.dc) || 0}` : esc(t("Group.HiddenDc"))}</span></div>
    <div class="pkh-gc-meter${s.total < 0 ? " neg" : ""}"><div class="bar"><i style="width:${s.pct.toFixed(1)}%"></i></div>
      <b>${esc(t("Group.Progress", { total: s.total, target: s.target }))}</b></div>
    ${rolls ? `<ol class="pkh-gc-rolls">${rolls}</ol>` : ""}
    ${tail}
  </div>`;
}

/* the active GM records */

let chain = Promise.resolve(false);
/** One change at a time: two rolls arriving together both land on the card. */
function queue(fn) {
  chain = chain.then(fn).catch(err => { console.warn(`${MODULE_ID} | group check`, err); return false; });
  return chain;
}

function write(message, data) {
  return message.update({ content: cardHtml(data), [`flags.${MODULE_ID}.${FLAG}`]: data });
}

/** Who sent it: Foundry's sender id when it gives one (then the payload must agree), else the payload's. */
function senderOf(user, senderId) {
  if (senderId && user && senderId !== user) return null;
  return game.users.get(senderId ?? user) ?? null;
}

async function applyRoll({ messageId, actorId, skill, degree, user, res = null } = {}, senderId = null) {
  if (!isActiveGM()) return false;
  const message = game.messages.get(messageId);
  const data = dataOf(message);
  const sender = senderOf(user, senderId);
  const actor = game.actors.get(actorId);
  if (!data || data.done || !sender || !actor) return false;
  // Only the character's owner (or a GM) may roll for it.
  if (!sender.isGM && !actor.testUserPermission(sender, "OWNER")) return false;
  const next = recordRoll(data, { id: actor.id, name: displayName(actor.name), skill, degree: Number(degree), res });
  if (!next) return false;
  await write(message, next);
  return true;
}

/** Active GM: a Hero Point reroll made from the card (the owner's screen spent the point and rolled) replaces that row, once. */
async function applyCardReroll({ messageId, actorId, degree, user, res = null } = {}, senderId = null) {
  if (!isActiveGM()) return false;
  const message = game.messages.get(messageId);
  const data = dataOf(message);
  const sender = senderOf(user, senderId);
  const actor = game.actors.get(actorId);
  if (!data || !sender || !actor) return false;
  if (!sender.isGM && !actor.testUserPermission(sender, "OWNER")) return false;
  const next = rerollRoll(data, { id: actor.id, degree: Number(degree), by: "hero-points", res });
  if (!next) return false;
  await write(message, next);
  return true;
}

/** Active GM: a participant's check was rerolled through the system — the card takes the kept result in place of the first, once. */
async function applyReroll({ id, degree, resource } = {}) {
  if (!isActiveGM()) return false;
  const [messageId, actorId] = String(id ?? "").split("-");
  const message = game.messages.get(messageId);
  const next = rerollRoll(dataOf(message), { id: actorId, degree, by: resource === "hero-points" ? "hero-points" : true });
  if (!next) return false;
  await write(message, next);
  return true;
}

async function applyEnd({ messageId, user } = {}, senderId = null) {
  if (!isActiveGM() || !senderOf(user, senderId)?.isGM) return false;
  const message = game.messages.get(messageId);
  const next = endCheck(dataOf(message));
  if (!next) return false;
  await write(message, next);
  return true;
}

/** Active GM: check a roll sent from a player's screen (or its own) and put it on the card. Resolves true when recorded. */
export function receiveRoll(payload, senderId = null) {
  return queue(() => applyRoll(payload, senderId));
}

export function receiveEnd(payload, senderId = null) {
  return queue(() => applyEnd(payload, senderId));
}

/** Active GM: a Hero Point reroll made from the card. Resolves true when the row was replaced. */
export function receiveCardReroll(payload, senderId = null) {
  return queue(() => applyCardReroll(payload, senderId));
}

function onSocket(payload, senderId) {
  const from = typeof senderId === "string" ? senderId : null;
  if (payload?.action === "group-roll") receiveRoll(payload, from);
  else if (payload?.action === "group-end") receiveEnd(payload, from);
  else if (payload?.action === "group-reroll") receiveCardReroll(payload, from);
}

/* rolling from the card */

/** Participants still to roll whom this user may roll for. */
function rollable(data) {
  return summary(data).waiting.map(id => game.actors.get(id)).filter(a => a?.isOwner);
}

/** A player with several: the HUD's character, else their assigned one, else the first. */
function pickOwn(list) {
  const hud = game.pf2eKrHud?.hud?.actor;
  return list.find(a => a.id === hud?.id) ?? list.find(a => a.id === game.user.character?.id) ?? list[0] ?? null;
}

/** The d20 as rolled (the kept one of a fortune/misfortune pair), or null. */
function naturalOf(roll) {
  const n = roll?.naturalResult ?? (roll?.dice ?? []).find(d => d?.faces === 20)?.total;
  return Number.isFinite(Number(n)) ? Number(n) : null;
}

/** PF2e's own rule (CheckRoll#isRerollable): not a reroll already, not a fortune/misfortune "roll twice"; and there is a d20 to roll. */
function rerollableOf(roll) {
  if (!(roll?.dice ?? []).some(d => d?.faces === 20)) return false;
  if (typeof roll.isRerollable === "boolean") return roll.isRerollable;
  return !roll.options?.isReroll && !(roll.dice ?? []).some(d => (d.modifiers ?? []).some(m => /^k[hl]/.test(String(m))));
}

/**
 * What a check rolled, for the row: from the roll, and from the message data PF2e builds for it even without posting it (its callback gets
 * that unsaved message: flags.pf2e.modifiers, flags.pf2e.context.dosAdjustments). `stat`: the statistic, for the modifiers when there is none.
 */
export function resultOf(roll, msg = null, stat = null) {
  if (!roll || !Number.isFinite(Number(roll.total))) return null;
  const flags = msg?.flags?.[game.system?.id] ?? msg?.flags?.pf2e ?? {};
  const mods = Array.isArray(flags.modifiers) ? flags.modifiers : (stat?.check?.modifiers ?? stat?.modifiers ?? []);
  return cleanResult({
    total: roll.total,
    nat: naturalOf(roll),
    formula: roll.formula ?? roll._formula ?? "",
    mods: mods.filter(m => m && m.enabled !== false && m.ignored !== true).map(m => ({ label: localizeMaybe(m.label ?? m.slug ?? ""), value: Number(m.modifier ?? m.value) || 0 })),
    hide: roll.options?.showBreakdown === false,
    rr: rerollableOf(roll),
    adj: flags.context?.dosAdjustments ?? null,
    roll: typeof roll.toJSON === "function" ? roll.toJSON() : null
  });
}

const wait = ms => new Promise(r => setTimeout(r, ms));
/**
 * Show the dice: with no roll card, Dice So Nice does not see the roll by itself — ask it (everyone sees them, as the card is public;
 * waits for the dice to land, at most a few seconds). Without it: the dice sound Foundry plays for a roll message.
 */
async function showDice(roll) {
  const dsn = game.dice3d;
  if (typeof dsn?.showForRoll === "function" && game.modules?.get("dice-so-nice")?.active) {
    try { await Promise.race([dsn.showForRoll(roll, game.user, true), wait(6000)]); } catch (err) { console.warn(`${MODULE_ID} | dice`, err); }
    return;
  }
  try {
    const src = globalThis.CONFIG?.sounds?.dice;
    if (src) (foundry.audio?.AudioHelper ?? globalThis.AudioHelper)?.play({ src, volume: 0.8, autoplay: true, loop: false }, true);
  } catch (_) { /* no sound */ }
}

/** Roll the check; true once the result is on its way to the GM. */
async function rollFor(message, skill, actor) {
  const data = dataOf(message);
  if (!data || data.done) return false;
  if (!actor) { ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NoActor")}`); return false; }
  const stat = statisticOf(actor, skill);
  if (!stat?.roll) { ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NoSkill", { name: displayName(actor.name) })}`); return false; }
  // Nobody could record it: don't spend the roll.
  if (!game.users.activeGM) { ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NoGm")}`); return false; }
  let built = null;
  const roll = await stat.roll({
    // visible: false keeps the DC from players (the row's details show it only where the card does).
    dc: { value: Number(data.dc) || 0, visible: !!data.showDc },
    label: `${data.title || t("Group.Title")}: ${stat.label ?? skillLabel(skill)}`,
    // (the tag: a Hero Point reroll of this check finds its row on the card again — rutz-reroll.mjs)
    extraRollOptions: ["action:group-check", rerollTag(MODULE_ID, `${message.id}-${actor.id}`)],
    // No roll card of its own (pf2e 7.x and 8.x: Statistic#roll → context.createMessage → roll.toMessage(…, { create: false })):
    // the result lives on this card's row. The callback still gets the message data PF2e built, unsaved.
    createMessage: false,
    callback: (r, _outcome, msg) => { built = resultOf(r, msg, stat); }
  });
  const degree = roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess;
  if (!Number.isInteger(degree)) return false;   // the roll dialog was closed
  const res = built ?? resultOf(roll, null, stat);
  await showDice(roll);
  const payload = { action: "group-roll", messageId: message.id, actorId: actor.id, skill, degree, user: game.user.id, res };
  if (isActiveGM()) receiveRoll(payload, game.user.id);
  else game.socket.emit(SOCKET, payload);
  return true;
}

/* Hero Point rerolls from the card */

/** PF2e: spend one of the character's Hero Points. → true when spent */
async function spendHeroPoint(actor) {
  const n = Number(actor?.system?.resources?.heroPoints?.value ?? 0);
  if (!(n > 0)) return false;
  try {
    if (typeof actor.updateResource === "function") await actor.updateResource("hero-points", n - 1);
    else await actor.update({ "system.resources.heroPoints.value": n - 1 });
    return true;
  } catch (err) { console.warn(`${MODULE_ID} | hero point`, err); return false; }
}

/** The first roll again, as PF2e's own reroll does it (Check.rerollFromMessage: the old roll cloned — same dice, same modifiers — and rolled). */
async function rollAgain(json) {
  const R = foundry.dice?.Roll ?? globalThis.Roll;
  let old = null;
  try { old = R.fromData(json); } catch (err) { console.warn(`${MODULE_ID} | reroll`, err); }
  if (!old?.clone) return null;
  const fresh = old.clone();
  fresh.options.isReroll = true;
  delete fresh.options.degreeOfSuccess;
  return fresh.evaluate({ allowInteractive: true });
}

const rerolling = new Set();

/** Why this user can't reroll this row now (a lang key), or null when they can. Not the row's owner or a GM: "" (no menu at all). */
function rerollBlock(message, row, actor) {
  if (!row || !actor || !(actor.isOwner || game.user.isGM)) return "";
  if (row.rerolled) return "Group.Notify.RerollDone";
  if (!row.res?.roll) return canSystemReroll(messageOfTag(MODULE_ID, `${message.id}-${row.id}`)) ? (rerollMeans(actor) ? null : "Group.Notify.NoHeroPoint") : "";
  if (!canRerollRow(row)) return "Group.Notify.RerollFortune";
  return rerollMeans(actor) ? null : "Group.Notify.NoHeroPoint";
}

/**
 * The row owner's (or a GM's) Hero Point reroll: the point is spent here, the check rolled again and judged against the card's DC with the
 * check's own degree adjustments; the new result must be taken (PF2e) and goes to the active GM, who replaces the row and marks it. Once.
 * A row from before this version has a roll card in the log: the system rerolls that one and the watch below puts it on the row.
 */
async function rerollFromCard(message, actorId) {
  const data = dataOf(message);
  const row = (data?.rolls ?? []).find(r => r.id === actorId);
  const actor = game.actors.get(actorId);
  const block = rerollBlock(message, row, actor);
  if (block !== null) { if (block) ui.notifications.warn(`Rutz's HUD | ${t(block)}`); return false; }
  if (!game.users.activeGM) { ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.RerollNoGm")}`); return false; }
  if (!row.res?.roll) return systemReroll(messageOfTag(MODULE_ID, `${message.id}-${actorId}`)).catch(() => false);
  const key = `${message.id}-${actorId}`;
  if (rerolling.has(key)) return false;
  rerolling.add(key);
  try {
    if (!(await spendHeroPoint(actor))) { ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NoHeroPoint")}`); return false; }
    const roll = await rollAgain(row.res.roll);
    if (!roll) return false;
    const nat = naturalOf(roll);
    const degree = degreeOf({ total: roll.total, nat, dc: data.dc, adj: row.res.adj });
    if (!Number.isInteger(degree)) return false;
    roll.options.degreeOfSuccess = degree;
    const res = cleanResult({ ...row.res, total: roll.total, nat, formula: roll.formula, rr: false, roll: roll.toJSON() });
    await showDice(roll);
    const payload = { action: "group-reroll", messageId: message.id, actorId, degree, user: game.user.id, res };
    if (isActiveGM()) receiveCardReroll(payload, game.user.id);
    else game.socket.emit(SOCKET, payload);
    return true;
  } finally { rerolling.delete(key); }
}

function endFromCard(message) {
  const payload = { action: "group-end", messageId: message.id, user: game.user.id };
  if (isActiveGM()) receiveEnd(payload, game.user.id);
  else game.socket.emit(SOCKET, payload);
}

/* a row's details and menu */

const opened = new Set();   // rows opened on this screen ("<message>-<actor>"): they stay open when the card is redrawn
const signedText = n => (n < 0 ? `−${-n}` : `+${n}`);

/** What was rolled, for this viewer: the DC only where the card shows it (or to the GM), the modifiers where PF2e would show them. */
export function resultHtml(data, row, { isGM = false, reroll = false } = {}) {
  const res = row?.res;
  if (!res) return "";
  const showDc = isGM || !!data.showDc;
  const nat = res.nat;
  const mod = nat === null ? null : res.total - nat;
  const die = nat === null ? "" : `<span class="die${nat === 20 ? " n20" : nat === 1 ? " n1" : ""}" data-tooltip="${esc(res.formula)}"><i class="fa-solid fa-dice-d20"></i> ${nat}</span>`;
  const line = `<div class="line">${die}${mod === null ? "" : `<span class="mod">${signedText(mod)}</span><span class="eq">=</span>`}<b class="tot">${res.total}</b>
    ${showDc ? `<span class="dc">DC ${Number(data.dc) || 0}</span>` : ""}</div>`;
  const mods = (!res.hide || isGM) && res.mods?.length
    ? `<div class="mods">${res.mods.map(m => `<span>${esc(m.label)} ${signedText(m.value)}</span>`).join("")}</div>` : "";
  const formula = res.formula ? `<div class="formula">${esc(res.formula)}</div>` : "";
  const first = row.first
    ? `<div class="first"><i class="fa-solid fa-rotate-left"></i> ${esc(t("Group.First"))}: ${row.first.total ?? "?"}${Number.isInteger(row.first.degree) ? ` · ${esc(t(`Group.Degree.${DEGREES[row.first.degree]}`))}` : ""}</div>` : "";
  const button = reroll ? `<button type="button" data-gc="reroll"><i class="fa-solid fa-hospital-symbol"></i> ${esc(t("Group.Reroll"))}</button>` : "";
  return `<div class="pkh-gc-res">${line}${mods}${formula}${first}${button}</div>`;
}

function toggleRow(li, message, open) {
  const data = dataOf(message);
  const row = (data?.rolls ?? []).find(r => r.id === li.dataset.id);
  const key = `${message.id}-${li.dataset.id}`;
  li.querySelector(".pkh-gc-res")?.remove();
  if (!open || !row?.res) { opened.delete(key); li.classList.remove("open"); return; }
  opened.add(key);
  li.classList.add("open");
  const reroll = rerollBlock(message, row, game.actors.get(row.id)) === null;
  li.insertAdjacentHTML("beforeend", resultHtml(data, row, { isGM: game.user.isGM, reroll }));
}

let menuEl = null;
let menuOutside = null;
function closeMenu() {
  menuEl?.remove();
  menuEl = null;
  if (menuOutside) document.removeEventListener("pointerdown", menuOutside, true);
  menuOutside = null;
}

/** The row's menu (right-click / long press): Hero Point reroll, greyed out with the reason when it can't be done now. */
function openRowMenu(message, actorId, x, y) {
  const data = dataOf(message);
  const row = (data?.rolls ?? []).find(r => r.id === actorId);
  const block = rerollBlock(message, row, game.actors.get(actorId));
  if (block === "") return false;
  closeMenu();
  menuEl = document.body.appendChild(document.createElement("section"));
  menuEl.id = "pkh-gc-menu";
  menuEl.innerHTML = `<button type="button" data-gc="reroll"${block ? " disabled" : ""}><i class="fa-solid fa-hospital-symbol"></i> ${esc(t("Group.Reroll"))}</button>
    ${block ? `<small>${esc(t(block))}</small>` : ""}`;
  menuEl.style.left = `${Math.max(4, Math.min(window.innerWidth - menuEl.offsetWidth - 4, x))}px`;
  menuEl.style.top = `${Math.max(4, Math.min(window.innerHeight - menuEl.offsetHeight - 4, y))}px`;
  const menu = menuEl;
  const outside = e => { if (!menu.contains(e.target)) closeMenu(); };
  setTimeout(() => { if (menuEl !== menu) return; menuOutside = outside; document.addEventListener("pointerdown", outside, true); }, 0);
  menu.querySelector("[data-gc=reroll]").addEventListener("click", () => {
    closeMenu();
    rerollFromCard(message, actorId);
  });
  return true;
}

/** Rows: a click opens what was rolled; right-click, a long press (touch) or the opened row's button rerolls with a Hero Point. */
function wireRows(message, card) {
  for (const li of card.querySelectorAll(".pkh-gc-rolls li[data-id]")) {
    if (opened.has(`${message.id}-${li.dataset.id}`)) toggleRow(li, message, true);
    let press = null, pressed = false;
    const cancel = () => { clearTimeout(press?.timer); press = null; };
    li.addEventListener("click", ev => {
      if (pressed) { pressed = false; return; }   // the long press opened the menu
      const btn = ev.target.closest("button[data-gc=reroll]");
      if (btn) { ev.stopPropagation(); btn.disabled = true; rerollFromCard(message, li.dataset.id).then(ok => { if (!ok) btn.disabled = false; }); return; }
      if (!li.classList.contains("has-res") || ev.target.closest(".pkh-gc-res")) return;
      toggleRow(li, message, !li.classList.contains("open"));
    });
    li.addEventListener("contextmenu", ev => {
      cancel();   // (a touch browser that sends contextmenu on a long press: one menu)
      // Only when there is a menu for this user: otherwise the chat's own message menu.
      if (!openRowMenu(message, li.dataset.id, ev.clientX, ev.clientY)) return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    li.addEventListener("pointerdown", ev => {
      pressed = false;
      if (ev.pointerType === "mouse" || ev.button > 0) return;
      cancel();
      press = { x: ev.clientX, y: ev.clientY, timer: setTimeout(() => { press = null; pressed = openRowMenu(message, li.dataset.id, ev.clientX, ev.clientY); }, 550) };
    });
    li.addEventListener("pointermove", ev => { if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 8) cancel(); });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) li.addEventListener(type, cancel);
  }
}

/** Buttons on the card: a player rolls for their own character; the GM picks whom from a list and may end it. */
function wireCard(message, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const card = root?.querySelector?.(".pkh-gc");
  const data = dataOf(message);
  if (!card || !data) return;
  wireRows(message, card);
  if (data.done) { card.querySelector(".pkh-gc-buttons")?.remove(); return; }
  const mine = rollable(data);
  let select = null;
  if (game.user.isGM) {
    const picked = (globalThis.canvas?.tokens?.controlled ?? []).map(tk => tk.actor?.id).find(id => mine.some(a => a.id === id));
    const row = document.createElement("div");
    row.className = "pkh-gc-gm";
    row.innerHTML = `<select aria-label="${esc(t("Group.Roller"))}" data-tooltip="${esc(t("Group.Roller"))}">${mine.map(a =>
      `<option value="${a.id}"${a.id === picked ? " selected" : ""}>${esc(displayName(a.name))}</option>`).join("")}</select>
      <button type="button" data-gc="end"><i class="fa-solid fa-flag-checkered"></i> ${esc(t("Group.End"))}</button>`;
    card.append(row);
    select = row.querySelector("select");
    row.querySelector("[data-gc=end]").addEventListener("click", ev => {
      ev.currentTarget.disabled = true;
      endFromCard(message);
    });
  }
  const buttons = [...card.querySelectorAll("button[data-gc=roll]")];
  for (const btn of buttons) {
    if (!mine.length) { btn.disabled = true; continue; }
    btn.addEventListener("click", async () => {
      const actor = game.user.isGM ? game.actors.get(select?.value ?? "") ?? null : pickOwn(mine);
      buttons.forEach(b => (b.disabled = true));
      let sent = false;
      try { sent = await rollFor(message, btn.dataset.skill, actor); } finally {
        // Sent: the card is redrawn by the GM. Not sent: try again.
        if (!sent) buttons.forEach(b => (b.disabled = false));
      }
    });
  }
}

/* the GM's setup window */

let setup = null;   // kept for this session: the next challenge often uses the same skills and people
let win = null;

function candidates() {
  return partyPcs();
}

function freshSetup() {
  return { title: "", skills: [], dc: null, showDc: true, ids: candidates().map(a => a.id), target: null, texts: {} };
}

function chosen() {
  const ids = new Set(setup.ids);
  return candidates().filter(a => ids.has(a.id));
}

function levelInfo() {
  const level = partyLevelOf(chosen());
  return level === null ? null : { level, dc: LEVEL_DC[level] };
}

function quickHtml() {
  const info = levelInfo();
  if (!info) return "";
  const btn = (dc, label) => `<button type="button" data-dc="${dc}">${esc(label)} <b>${dc}</b></button>`;
  return btn(info.dc, t("Group.LevelDc", { lv: info.level })) + ADJUST.map(([key, d]) => btn(info.dc + d, t(`Request.Adjust.${key}`))).join("");
}

function autoTargetText() {
  return t("Group.Auto", { n: targetFor(setup.ids.length) });
}

function setupHtml() {
  const pcs = candidates();
  const ids = new Set(setup.ids);
  const skills = new Set(setup.skills);
  const dc = setup.dc ?? levelInfo()?.dc ?? LEVEL_DC[1];
  const chip = s => `<button type="button" class="chip${skills.has(s.slug) ? " on" : ""}" data-skill="${esc(s.slug)}">${esc(s.label)}</button>`;
  const chips = skillChoices().map(chip).join("");
  // Lores: those of the party's PCs (a PC without the chosen Lore rolls one of the other skills on the card).
  const lores = loreChoices(pcs).map(chip).join("");
  const people = pcs.length
    ? pcs.map(a => `<label><input type="checkbox" data-id="${a.id}"${ids.has(a.id) ? " checked" : ""}> ${esc(displayName(a.name))}</label>`).join("")
    : `<p class="hint">${esc(t("Group.NoPcs"))}</p>`;
  const texts = TIERS.map(tier => `<label for="pkh-gc-text-${tier}">${esc(t(`Group.Tier.${tier}`))}</label>
    <input type="text" id="pkh-gc-text-${tier}" data-text="${tier}" maxlength="300" value="${esc(setup.texts[tier] ?? "")}" placeholder="${esc(t(`Group.Text.${tier}`))}">`).join("");
  // The middle scrolls when the window is made smaller; the start button stays under it.
  return `<div class="pkh-gc-setup"><div class="pkh-win-body">
    <input type="text" name="title" maxlength="80" value="${esc(setup.title)}" placeholder="${esc(t("Group.Name"))}">
    <div><h4>${esc(t("Group.Skills"))}</h4><div class="pkh-gc-chips">${chips}</div></div>
    ${lores ? `<div><h4>${esc(t("Group.Lores"))}</h4><div class="pkh-gc-chips">${lores}</div></div>` : ""}
    <div class="row">
      <label>DC <input type="number" name="dc" min="1" max="60" value="${dc}"></label>
      <span class="quick">${quickHtml()}</span>
    </div>
    <label class="row"><input type="checkbox" name="showDc"${setup.showDc ? " checked" : ""}> ${esc(t("Group.ShowDc"))}</label>
    <div><h4>${esc(t("Group.People"))}</h4><div class="pkh-gc-people">${people}</div></div>
    <div class="row" data-tooltip="${esc(t("Group.TargetTip"))}">
      <label>${esc(t("Group.Target"))} <input type="number" name="target" min="1" max="99" value="${setup.target ?? ""}" placeholder="${targetFor(setup.ids.length)}"></label>
      <small class="auto">${esc(autoTargetText())}</small>
    </div>
    <details class="texts"><summary>${esc(t("Group.Texts"))}</summary><div class="pkh-gc-texts">${texts}</div></details>
    </div>
    <div class="pkh-seat-buttons"><button type="button" data-act="start" class="primary"><i class="fa-solid fa-people-group"></i> ${esc(t("Group.Start"))}</button></div>
  </div>`;
}

/** Fresh numbers after the participants change: the level DCs, the automatic target. */
function refreshDerived(root) {
  root.querySelector(".quick").innerHTML = quickHtml();
  root.querySelector(".auto").textContent = autoTargetText();
  root.querySelector("[name=target]").placeholder = String(targetFor(setup.ids.length));
}

async function start(root, app) {
  const ids = chosen().map(a => a.id);
  const lores = loreChoices(candidates());
  const skills = [...skillChoices(), ...lores].map(s => s.slug).filter(slug => setup.skills.includes(slug));
  const labels = Object.fromEntries(lores.filter(l => skills.includes(l.slug)).map(l => [l.slug, l.label]));
  const dc = Math.round(Number(root.querySelector("[name=dc]").value) || 0);
  if (!skills.length) return ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NeedSkill")}`);
  if (!ids.length) return ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NeedPeople")}`);
  if (!(dc > 0)) return ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.NeedDc")}`);
  const typed = Math.round(Number(setup.target) || 0);
  const texts = Object.fromEntries(TIERS.map(tier => [tier, String(setup.texts[tier] ?? "").trim()]).filter(([, v]) => v));
  const data = {
    title: setup.title.trim(), skills, ...(Object.keys(labels).length ? { labels } : {}), dc, showDc: !!setup.showDc,
    target: typed > 0 ? typed : targetFor(ids.length), ids, rolls: [], texts, done: null
  };
  await ChatMessage.create({ speaker: { alias: t("Group.Title") }, content: cardHtml(data), flags: { [MODULE_ID]: { [FLAG]: data } } });
  // Skills, DC and people stay for the next one.
  Object.assign(setup, { title: "", target: null, texts: {}, dc });
  app.close();
}

function wireSetup(root, app) {
  if (app._pkhWired) return;
  app._pkhWired = true;
  root.addEventListener("click", ev => {
    const chip = ev.target.closest(".chip[data-skill]");
    if (chip) {
      const slug = chip.dataset.skill;
      setup.skills = setup.skills.includes(slug) ? setup.skills.filter(s => s !== slug) : [...setup.skills, slug];
      chip.classList.toggle("on", setup.skills.includes(slug));
      return;
    }
    const quick = ev.target.closest("button[data-dc]");
    if (quick) {
      setup.dc = Number(quick.dataset.dc);
      root.querySelector("[name=dc]").value = setup.dc;
      return;
    }
    if (ev.target.closest("button[data-act=start]")) start(root, app);
  });
  root.addEventListener("input", ev => {
    const el = ev.target;
    if (el.name === "title") setup.title = el.value;
    else if (el.name === "dc") setup.dc = Number(el.value) || null;
    else if (el.name === "target") setup.target = Number(el.value) || null;
    else if (el.dataset.text) setup.texts[el.dataset.text] = el.value;
  });
  root.addEventListener("change", ev => {
    const el = ev.target;
    if (el.name === "showDc") setup.showDc = el.checked;
    if (!el.dataset.id) return;
    const ids = new Set(setup.ids);
    if (el.checked) ids.add(el.dataset.id); else ids.delete(el.dataset.id);
    setup.ids = candidates().map(a => a.id).filter(id => ids.has(id));
    refreshDerived(root);
  });
}

/** API (game.pf2eKrHud.groupCheck): the GM's setup window. */
export function openGroupCheck() {
  if (!game.user.isGM) return null;
  setup ??= freshSetup();
  // People who left the party since last time drop off the list.
  const now = new Set(candidates().map(a => a.id));
  setup.ids = setup.ids.filter(id => now.has(id));
  if (!setup.ids.length) setup.ids = [...now];
  if (win?.rendered) {
    win.render();
    win.bringToFront?.();
    return win;
  }
  win = new SimpleWindow({ id: `${MODULE_ID}-group-check`, title: t("Group.Title"), width: 420, html: setupHtml, onRender: wireSetup, classes: ["pkh-fit"] });
  win.render({ force: true });
  return win;
}

/** At init: cards already in the chat log get their buttons when first drawn. */
export function initGroupCheckCards() {
  Hooks.on("renderChatMessageHTML", wireCard);
  // A check rolled with its own roll card (a card from before rolls stopped posting one) is rerolled through the system (PF2e's
  // "Reroll using a Hero Point" on that message, or the row's menu): the active GM puts the new result on the card.
  watchRerolls(MODULE_ID, info => queue(() => applyReroll(info)), { onNoGM: () => ui.notifications.warn(`Rutz's HUD | ${t("Group.Notify.RerollNoGm")}`) });
}

/** (for tests) what the watch runs on the GM's side */
export const receiveReroll = info => queue(() => applyReroll(info));
/** (for tests) the roller's side: a card button's roll, a row's Hero Point reroll, the card's wiring */
export const forTests = { rollFor, rerollFromCard, wireCard, closeMenu };

/** At ready: the active GM listens for rolls and 끝내기 from other screens. */
export function initGroupCheck() {
  game.socket?.on(SOCKET, onSocket);
}
