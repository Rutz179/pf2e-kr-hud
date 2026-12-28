import { MODULE_ID, esc, setting, t } from "./shared.mjs";

const UNITS = ["rounds", "minutes", "hours", "days", "unlimited"];
const UNIT_WORDS = [[/round|라운드/i, "rounds"], [/minute|분/i, "minutes"], [/hour|시간/i, "hours"], [/day|일/i, "days"]];

const slugs = () => Object.keys(CONFIG.PF2E?.conditionTypes ?? {}).filter(s => game.pf2e.ConditionManager.getCondition(s));
const conditionOf = slug => game.pf2e.ConditionManager.getCondition(slug);
const labelOf = slug => conditionOf(slug)?.name ?? slug;
const valued = slug => conditionOf(slug)?.system?.value?.isValued === true;

function spellDuration(spell) {
  const text = String(spell?.system?.duration?.value ?? "");
  const n = Number(/(\d+)/.exec(text)?.[1]);
  const unit = UNIT_WORDS.find(([re]) => re.test(text))?.[1];
  return n && unit ? { value: n, unit } : { value: 1, unit: "minutes" };
}

function spellConditions(spell) {
  const all = slugs().map(conditionOf);
  const out = [];
  const text = String(spell?.system?.description?.value ?? "");
  for (const m of text.matchAll(/@UUID\[Compendium\.[^\]]*conditionitems\.(?:Item\.)?([^\].]+)\](?:\{([^}]*)\})?/g)) {
    const c = all.find(x => x.id === m[1] || x.name === m[1] || x.slug === m[1]);
    if (!c) continue;
    const value = valued(c.slug) ? Number(/(\d+)\s*$/.exec(m[2] ?? "")?.[1]) || 1 : null;
    if (!out.some(o => o.slug === c.slug && o.value === value)) out.push({ slug: c.slug, value });
  }
  return out;
}

function spellPersistent(spell) {
  const m = /@Damage\[\(?([\dd+\-\s]+?)\)?\[([^\]]*persistent[^\]]*)\]/i.exec(String(spell?.system?.description?.value ?? ""));
  const type = m?.[2].split(",").map(x => x.trim()).find(x => x in (CONFIG.PF2E?.damageTypes ?? {}));
  return m && type ? { formula: m[1].trim(), type } : { formula: "", type: "fire" };
}

function targetActors() {
  const tokens = game.user.targets.size ? [...game.user.targets] : canvas?.tokens?.controlled ?? [];
  return [...new Set(tokens.map(tk => tk.actor).filter(Boolean))];
}

async function apply(actors, { slug, value, duration, unit, persistent, resave }, spell, caster) {
  const condition = slug ? conditionOf(slug) : null;
  const pd = persistent ? conditionOf("persistent-damage") : null;
  if (!condition && !pd && !resave) return 0;
  if (pd && !condition && !resave) {
    const source = pd.toObject();
    delete source._id;
    source.flags = { ...source.flags, [MODULE_ID]: { timed: { label: pd.name } } };
    source.system.persistent = { ...source.system.persistent, formula: persistent.formula, damageType: persistent.type, dc: 15 };
    let n = 0;
    for (const actor of actors) {
      try { await actor.createEmbeddedDocuments("Item", [source]); n++; } catch (err) { console.warn(MODULE_ID, "timed condition", err); }
    }
    return n;
  }
  const label = condition ? `${condition.name}${value ? ` ${value}` : ""}` : pd ? pd.name : t("Timed.Resave");
  const name = `${spell?.name ?? t("Timed.Title")}: ${label}`;
  const rules = [];
  if (condition) {
    const rule = { key: "GrantItem", uuid: condition.sourceId ?? condition.uuid, onDeleteActions: { grantee: "restrict" } };
    if (value) rule.alterations = [{ mode: "override", property: "badge-value", value }];
    rules.push(rule);
  }
  if (pd) rules.push({ key: "GrantItem", uuid: pd.sourceId ?? pd.uuid, allowDuplicate: true, alterations: [{ mode: "override", property: "persistent-damage", value: { formula: persistent.formula, damageType: persistent.type, dc: 15 } }] });
  const data = {
    type: "effect", name, img: spell?.img ?? condition.img,
    system: {
      description: { value: spell?.sourceId || spell?.uuid ? `<p>@UUID[${spell.sourceId ?? spell.uuid}]</p>` : "" },
      level: { value: spell?.rank ?? 1 },
      duration: unit === "unlimited" ? { value: -1, unit, expiry: null, sustained: false } : { value: duration, unit, expiry: "turn-start", sustained: false },
      tokenIcon: { show: false },
      rules
    }
  };
  data.flags = { [MODULE_ID]: { timed: { label }, ...(resave ? { resave } : {}) } };
  if (caster) data.system.context = { origin: { actor: caster.uuid, token: caster.getActiveTokens?.()[0]?.document?.uuid ?? null, item: spell?.uuid ?? null, spellcasting: null, rollOptions: [] }, target: null, roll: null };
  let n = 0;
  for (const actor of actors) {
    try { await actor.createEmbeddedDocuments("Item", [data]); n++; }
    catch (err) {
      console.warn(MODULE_ID, "timed condition", err);
      const { context, ...system } = data.system;
      try { await actor.createEmbeddedDocuments("Item", [{ ...data, system }]); n++; } catch (_) {}
    }
  }
  return n;
}

export async function timedCondition({ spell = null, caster = null } = {}) {
  if (game.system.id !== "pf2e") return;
  const actors = targetActors();
  if (!actors.length) return ui.notifications.warn(t("Timed.NoTargets"));
  const found = spellConditions(spell);
  const pers = spellPersistent(spell);
  const saves = Object.keys(CONFIG.PF2E?.saves ?? {});
  const spellSave = spell?.system?.defense?.save?.statistic;
  const spellDc = spell?.spellcasting?.statistic?.dc?.value ?? "";
  const types = Object.entries(CONFIG.PF2E?.damageTypes ?? {}).map(([k, v]) => [k, game.i18n.localize(v)]).sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
  const dur = spellDuration(spell);
  const first = found[0] ?? { slug: "slowed", value: 1 };
  const options = list => list.map(s => `<option value="${s}" ${s === first.slug ? "selected" : ""}>${esc(labelOf(s))}</option>`).join("");
  const mine = [...new Set(found.map(f => f.slug))];
  const rest = slugs().filter(s => !mine.includes(s)).sort((a, b) => labelOf(a).localeCompare(labelOf(b), game.i18n.lang));
  const content = `<div class="pkh-timed">
    <p class="who">${esc(actors.map(a => a.name).join(", "))}</p>
    <div class="form-group"><label>${t("Timed.Condition")}</label><div class="form-fields">
      <select name="slug"><option value="">${t("Timed.None")}</option>${mine.length ? `<optgroup label="${esc(spell.name)}">${options(mine)}</optgroup><optgroup label="${t("Timed.Others")}">${options(rest)}</optgroup>` : options(rest)}</select>
      <input type="number" name="value" value="${first.value ?? 1}" min="1" max="9" step="1">
    </div></div>
    <div class="form-group"><label>${t("Timed.Duration")}</label><div class="form-fields">
      <input type="number" name="duration" value="${dur.value}" min="1" step="1">
      <select name="unit">${UNITS.map(u => `<option value="${u}" ${u === dur.unit ? "selected" : ""}>${t(`Timed.Unit.${u}`)}</option>`).join("")}</select>
    </div></div>
    <div class="form-group"><label>${t("Timed.Persistent")}</label><div class="form-fields">
      <input type="text" name="formula" value="${esc(pers.formula)}" placeholder="2d6">
      <select name="type">${types.map(([k, v]) => `<option value="${k}" ${k === pers.type ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
    </div></div>
    <div class="form-group"><label><input type="checkbox" name="resave"> ${t("Timed.Resave")}</label><div class="form-fields">
      <select name="save">${saves.map(k => `<option value="${k}" ${k === spellSave ? "selected" : ""}>${esc(game.i18n.localize(CONFIG.PF2E.saves[k]))}</option>`).join("")}</select>
      <input type="number" name="dc" value="${spellDc}" min="0" step="1" placeholder="DC">
    </div></div>
  </div>`;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: spell ? `${t("Timed.Title")}: ${spell.name}` : t("Timed.Title") },
    content,
    render: (_event, dialog) => {
      const root = dialog.element ?? dialog;
      const sel = root.querySelector('[name="slug"]'), val = root.querySelector('[name="value"]');
      const sync = () => {
        val.disabled = !sel.value || !valued(sel.value);
        const hit = found.find(f => f.slug === sel.value);
        if (hit?.value) val.value = hit.value;
      };
      sel?.addEventListener("change", sync);
      if (sel && val) sync();
    },
    buttons: [
      { action: "ok", label: t("Timed.Apply"), icon: "fa-solid fa-hourglass-half", default: true, callback: (_event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
      { action: "cancel", label: t("Timed.Cancel") }
    ],
    rejectClose: false
  }).catch(() => null);
  if (!picked || picked === "cancel") return;
  const formula = String(picked.formula ?? "").trim();
  if (formula && !Roll.validate(formula)) return ui.notifications.warn(t("Timed.BadFormula"));
  const resave = picked.resave && saves.includes(picked.save) && Number(picked.dc) > 0 ? { save: picked.save, dc: Number(picked.dc) } : null;
  if (!picked.slug && !formula && !resave) return;
  const n = await apply(actors, {
    slug: picked.slug || null,
    persistent: formula ? { formula, type: picked.type } : null,
    resave,
    value: picked.slug && valued(picked.slug) ? Math.max(1, Number(picked.value) || 1) : null,
    duration: Math.max(1, Number(picked.duration) || 1),
    unit: UNITS.includes(picked.unit) ? picked.unit : "minutes"
  }, spell, caster);
  ui.notifications.info(t("Timed.Done", { n }));
}

function addButton(message, root) {
  if (!game.user.isGM || setting("timedCondition", true) === false) return;
  const card = root.querySelector(".chat-card.item-card");
  const spell = message.item;
  if (!card || !spell?.isOfType?.("spell") || card.querySelector(".pkh-timed-btn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pkh-timed-btn";
  btn.innerHTML = `<i class="fa-solid fa-hourglass-half"></i> ${t("Timed.Button")}`;
  btn.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    timedCondition({ spell, caster: message.actor ?? spell.actor });
  });
  (card.querySelector(".card-buttons") ?? card).append(btn);
}

async function askResave(combatant) {
  if (!game.users.activeGM?.isSelf || setting("timedCondition", true) === false) return;
  const actor = combatant?.actor;
  for (const effect of actor?.itemTypes?.effect ?? []) {
    const r = effect.flags?.[MODULE_ID]?.resave;
    if (!r) continue;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor, token: combatant.token }),
      content: `<div class="pkh-resave"><p><strong>${esc(effect.name)}</strong> — ${t("Timed.ResaveCard")}</p><p>@Check[${r.save}|dc:${r.dc}]</p><button type="button" class="pkh-resave-end" data-uuid="${effect.uuid}"><i class="fa-solid fa-xmark"></i> ${t("Timed.End")}</button></div>`
    });
  }
}

function bindResave(root) {
  for (const btn of root.querySelectorAll(".pkh-resave-end")) {
    if (!game.user.isGM) { btn.remove(); continue; }
    btn.addEventListener("click", async ev => {
      ev.preventDefault();
      const effect = await fromUuid(btn.dataset.uuid).catch(() => null);
      if (effect) await effect.delete();
      btn.disabled = true;
      btn.innerHTML = `<i class="fa-solid fa-check"></i> ${t("Timed.Ended")}`;
    });
  }
}

export function registerTimedConditionSettings() {
  game.settings.register(MODULE_ID, "timedCondition", {
    name: "PKH.Settings.timedCondition.Name",
    hint: "PKH.Settings.timedCondition.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
}

export function initTimedCondition() {
  if (game.system.id !== "pf2e") return;
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { ...mod.api, timedCondition, timedEffects: actor => (actor?.items ?? []).filter(i => i.flags?.[MODULE_ID]?.timed) };
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;
    addButton(message, root);
    bindResave(root);
  });
  Hooks.on("pf2e.endTurn", combatant => { askResave(combatant); });
}
