import { MODULE_ID, setting, t } from "./shared.mjs";

const SLUG = "spellstrike-spent";
const spentOn = actor => actor?.itemTypes?.effect?.find(e => e.slug === SLUG) ?? null;
const isSpellstrike = message => message.item?.slug === "spellstrike" && !message.rolls?.length;
const isFocusCast = message => !!message.item?.isOfType?.("spell") && message.item.isFocusSpell && !message.rolls?.length;

async function spend(actor) {
  if (!actor || spentOn(actor)) return;
  await actor.createEmbeddedDocuments("Item", [{
    type: "effect", name: t("Spellstrike.Spent"), img: "systems/pf2e/icons/features/classes/spellstrike.webp",
    system: {
      slug: SLUG, description: { value: `<p>${t("Spellstrike.Desc")}</p>` }, level: { value: 1 },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, tokenIcon: { show: true },
      rules: [{ key: "RollOption", domain: "all", option: SLUG }]
    }
  }]);
}

async function recharge(actor) {
  const effect = spentOn(actor);
  if (!effect) return false;
  await effect.delete();
  return true;
}

function addButton(message, root) {
  const actor = message.actor;
  if (!isSpellstrike(message) || !actor?.isOwner || root.querySelector(".pkh-spellstrike-btn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pkh-spellstrike-btn";
  btn.innerHTML = `<i class="fa-solid fa-bolt"></i> ${t("Spellstrike.Recharge")}`;
  btn.addEventListener("click", async ev => {
    ev.preventDefault();
    ev.stopPropagation();
    ui.notifications.info(t(await recharge(actor) ? "Spellstrike.Recharged" : "Spellstrike.Ready", { name: actor.name }));
  });
  (root.querySelector(".card-buttons") ?? root.querySelector(".chat-card") ?? root.querySelector(".message-content") ?? root).append(btn);
}

export function registerSpellstrikeSettings() {
  game.settings.register(MODULE_ID, "spellstrikeTracker", {
    name: "PKH.Settings.spellstrikeTracker.Name",
    hint: "PKH.Settings.spellstrikeTracker.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
}

export function initSpellstrike() {
  if (game.system.id !== "pf2e") return;
  const on = () => setting("spellstrikeTracker", true) !== false;
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (userId !== game.user.id || !on()) return;
    const actor = message.actor;
    if (!actor?.isOwner) return;
    if (isSpellstrike(message)) spend(actor);
    else if (isFocusCast(message)) recharge(actor);
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (root && on()) addButton(message, root);
  });
}
