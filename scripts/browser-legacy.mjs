import { MODULE_ID, setting, t } from "./shared.mjs";

/* PF2e compendium browser: optionally hide legacy (pre-remaster) entries. The browser reads each pack's index through its PackLoader; the "remaster" field is added to what it reads and entries marked legacy are dropped before the browser sees them. */

export function registerBrowserLegacySettings() {
  game.settings.register(MODULE_ID, "browserHideLegacy", {
    name: "PKH.Settings.browserHideLegacy.Name",
    hint: "PKH.Settings.browserHideLegacy.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => game.pf2e?.compendiumBrowser?.resetInitializedTabs?.()
  });
}

export function initBrowserLegacy() {
  const loader = game.pf2e?.compendiumBrowser?.packLoader;
  if (!loader?.loadPacks || loader.loadPacks.__pkh) return;
  const original = loader.loadPacks.bind(loader);
  const wrapped = async function* (documentType, packs, indexFields = []) {
    const hide = setting("browserHideLegacy", false) === true;
    const fields = hide ? [...new Set([...indexFields, "system.publication.remaster"])] : indexFields;
    for await (const result of original(documentType, packs, fields)) {
      if (hide && result?.index) {
        // PackLoader can return the shared compendium index. Never delete from it:
        // re-enabling legacy must also restore entries for the builder and sheets.
        const index = new result.index.constructor();
        for (const entry of result.index.values()) {
          if (entry?.system?.publication?.remaster !== false) index.set(entry._id, entry);
        }
        yield { ...result, index };
      } else yield result;
    }
  };
  wrapped.__pkh = true;
  loader.loadPacks = wrapped;
}

/*
 * PF2e-KR left over (it is off, or no longer installed).
 * PF2e-KR (the Korean translation module) switches the browser to its Korean mirror packs: "PF2e-KR.<pack>" on, "pf2e.<pack>" off,
 * in PF2e's world setting. Turned off, it undoes that itself (and removes the empty "KR • …" compendium folders Foundry made from its
 * packFolders) — but not when it was switched off some other way, or by an older version: the browser then lists nothing for those packs.
 * The active GM's HUD finds that once at start and puts it right: PF2e-KR's entries out, and their pf2e twins that are off with them,
 * so PF2e decides those packs by its own default (as PF2e-KR's own clean-up does; other choices are kept); its empty folders go.
 */
const KR = "PF2e-KR";
const BROWSER_KEY = "compendiumBrowserPacks";
const isOff = entry => (typeof entry === "boolean" ? !entry : entry?.load === false);

/** PF2e's world setting with the browser's pack choices ({ tab: { "pkg.pack": { load } | boolean } }), as PF2e-KR finds it. */
function browserSettingKey() {
  const all = game.settings?.settings;
  if (!all) return null;
  const looks = v => !!v && typeof v === "object" && Object.values(v).some(tab => tab && typeof tab === "object" && Object.keys(tab).some(k => k.startsWith("pf2e.")));
  const keys = [...(all.has(`pf2e.${BROWSER_KEY}`) ? [BROWSER_KEY] : []),
    ...[...all.entries()].filter(([id, s]) => id.startsWith("pf2e.") && s.scope === "world").map(([id]) => id.slice(5)).filter(k => k !== BROWSER_KEY)];
  for (const key of keys) {
    try { if (looks(game.settings.get("pf2e", key))) return key; } catch (_) { /* not readable */ }
  }
  return null;
}

/** The choices without PF2e-KR's part (pure). → { next, twins, removed: [[tab, key]] } */
export function withoutKrChoices(value) {
  const next = foundry.utils.deepClone(value ?? {});
  const removed = [];
  let twins = 0;
  for (const [name, tab] of Object.entries(next ?? {})) {
    if (!tab || typeof tab !== "object") continue;
    for (const key of Object.keys(tab)) {
      if (!key.startsWith(`${KR}.`)) continue;
      const twin = `pf2e.${key.slice(KR.length + 1)}`;
      if (twin in tab && isOff(tab[twin])) { delete tab[twin]; removed.push([name, twin]); twins++; }
      delete tab[key];
      removed.push([name, key]);
    }
  }
  return { next, twins, removed };
}

/** Empty compendium folders PF2e-KR's packFolders made (pure; the same rule as PF2e-KR's turn-off.mjs). → { ids (deepest first), entries } */
export function krFolderPlan({ folders = [], config = {}, packs = [], names = new Set() } = {}) {
  const ours = id => String(id).startsWith(`${KR}.`);
  const held = new Set();
  for (const [id, entry] of Object.entries(config ?? {})) if (!ours(id) && entry?.folder) held.add(entry.folder);
  for (const pack of packs) if (!ours(pack.id) && pack.folder) held.add(pack.folder);
  const children = new Map();
  for (const f of folders) if (f.parent) children.set(f.parent, [...(children.get(f.parent) ?? []), f]);
  const memo = new Map();
  const removable = f => {
    if (memo.has(f.id)) return memo.get(f.id);
    memo.set(f.id, false);
    const ok = f.type === "Compendium" && names.has(f.name) && !held.has(f.id) && (children.get(f.id) ?? []).every(removable);
    memo.set(f.id, ok);
    return ok;
  };
  const byId = new Map(folders.map(f => [f.id, f]));
  const depth = (f, seen = new Set()) => (f?.parent && byId.has(f.parent) && !seen.has(f.id) ? 1 + depth(byId.get(f.parent), seen.add(f.id)) : 0);
  const ids = folders.filter(removable).sort((a, b) => depth(b) - depth(a)).map(f => f.id);
  const gone = new Set(ids);
  return { ids, entries: Object.entries(config ?? {}).filter(([id, e]) => ours(id) && gone.has(e?.folder)).map(([id]) => id) };
}

function krFolderNames() {
  const names = new Set();
  const walk = list => { for (const f of list ?? []) { if (f?.name) names.add(String(f.name)); walk(f?.folders); } };
  walk(game.modules?.get(KR)?.packFolders);
  return names;
}

async function removeKrFolders() {
  const names = krFolderNames();
  if (!names.size) return 0;   // PF2e-KR not installed: its folder names are unknown, nothing is guessed
  const parentOf = f => f?._source?.folder ?? f?.folder?.id ?? (typeof f?.folder === "string" ? f.folder : null) ?? null;
  const folders = (game.folders?.contents ?? []).map(f => ({ id: f.id, name: f.name, type: f.type, parent: parentOf(f) }));
  const config = game.settings.get("core", "compendiumConfiguration") ?? {};
  const packs = [...(game.packs ?? [])].map(p => ({ id: p.collection, folder: p.folder?.id ?? null }));
  const plan = krFolderPlan({ folders, config, packs, names });
  if (!plan.ids.length) return 0;
  if (plan.entries.length) {
    // their records go too (an entry with nothing else in it entirely), so Foundry makes the folders again when PF2e-KR comes back
    const next = foundry.utils.deepClone(config);
    for (const id of plan.entries) {
      const e = next[id];
      if (Object.keys(e ?? {}).every(k => k === "folder" || k === "sort")) delete next[id];
      else { delete e.folder; delete e.sort; }
    }
    await game.settings.set("core", "compendiumConfiguration", next);
  }
  const Folder = CONFIG.Folder?.documentClass ?? globalThis.Folder;
  for (const id of plan.ids) if (game.folders.get(id)) await Folder.deleteDocuments([id]);
  return plan.ids.length;
}

/** At ready (PF2e): the active GM, PF2e-KR off, its choices or empty folders left over → put back once, with a short notice. */
export async function restoreAfterKr() {
  if (!game.users?.activeGM?.isSelf || game.modules?.get(KR)?.active) return null;
  const done = { twins: 0, folders: 0 };
  try {
    const key = browserSettingKey();
    const { next, twins, removed } = key ? withoutKrChoices(game.settings.get("pf2e", key)) : { removed: [] };
    if (removed.length) {
      await game.settings.set("pf2e", key, next);
      done.twins = twins;
      const browser = game.pf2e?.compendiumBrowser;
      const live = browser?.settings;
      if (live && typeof live === "object") for (const [tab, k] of removed) if (live[tab] && typeof live[tab] === "object") delete live[tab][k];
      browser?.initCompendiumList?.();
      await browser?.resetInitializedTabs?.();
    }
  } catch (err) { console.warn(`${MODULE_ID} | PF2e-KR browser packs`, err); }
  try { done.folders = await removeKrFolders(); } catch (err) { console.warn(`${MODULE_ID} | PF2e-KR folders`, err); }
  const lines = [done.twins ? t("BrowserKr.Packs") : "", done.folders ? t("BrowserKr.Folders", { n: done.folders }) : ""].filter(Boolean);
  if (lines.length) ui.notifications.info(`Rutz's HUD | ${lines.join(" ")}`);
  return done;
}
