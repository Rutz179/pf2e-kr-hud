/**
 * Does the module have every file it loads?  (rutz-tools 2026-12-02g)
 *
 *   node tools/check-files.mjs [module folder]     lists what is wrong; exit code 1 when anything is
 *
 * Foundry loads module.json's esmodules, scripts, styles and languages, and each ES module loads what it imports.
 * One missing file, or one imported name the file does not export, and the whole module stops loading. That
 * happened three times with a folder put together from zips of changed files only (Tactics View 12-01: eight
 * files missing; Camp Cooking 12-02: an old forage.mjs without the wireForage main.mjs imports; Director 12-02:
 * two scripts never copied in).
 *
 * Checked, from module.json down:
 *   - the files module.json names (esmodules, scripts, styles, languages), and that module.json and the
 *     language files are JSON (a stylesheet or a language file is only a warning: the module still loads)
 *   - every relative import, followed file to file: `import … from "./x.mjs"`, `import "./x.mjs"`,
 *     `export … from "./x.mjs"`; "/modules/<this id>/…" too. `import("./x.mjs")` with a plain string is
 *     followed when the file is there (a missing one doesn't stop loading, and is often tried on purpose)
 *   - the names imported in braces and default imports are exported by that file (export * from … followed)
 *   - the letter case of every path: Windows ignores it, the Forge and Linux servers do not
 * Not checked: other packages ("../../other-module/…", "/systems/…"), paths built at run time, templates
 * and pictures named in strings.
 * Only text is read; nothing runs. Release (tools/release.mjs), builds (tools/edition.mjs) and Rutz Studio
 * (commit, release, the module card's check) all use this file.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = /\.(mjs|js|cjs)$/i;
const readText = file => fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
const norm = p => p.replace(/\\/g, "/");

/** Comments that would hide or fake an import: block comments that start a line and whole-line // comments. */
function code(text) {
  return text
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, m => m.replace(/[^\n]/g, " "))
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

const IMPORT_FROM = /(?:^|;)[ \t]*import\s*([\w$*{}\s,]*?)\s*from\s*(["'])([^"'\n]+)\2/gm;
const IMPORT_BARE = /(?:^|;)[ \t]*import\s*(["'])([^"'\n]+)\1/gm;
const EXPORT_FROM = /(?:^|;)[ \t]*export\s*(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(["'])([^"'\n]+)\2/gm;
const DYNAMIC = /\bimport\s*\(\s*(["'])([^"'`\n$]+)\1\s*\)/g;

/** The names `import <clause> from` needs from the other file ("default" for a default import). */
function importedNames(clause) {
  const c = clause.trim();
  if (!c) return [];
  const names = [];
  const braces = /\{([^}]*)\}/.exec(c);
  const head = c.replace(/\{[^}]*\}/, "").split(",").map(s => s.trim()).filter(Boolean);
  for (const h of head) if (!h.startsWith("*")) names.push("default");
  if (braces) for (const part of braces[1].split(",")) {
    const name = part.trim().split(/\s+as\s+/)[0]?.trim();
    if (name) names.push(name);
  }
  return names;
}
/** The names `export { … } from` needs (export * needs none). */
const reexportedNames = clause => (clause.startsWith("{") ? importedNames(clause) : []);

/** What a script exports: its names, and the files whose every export it passes on (export * from). */
function exportsOf(text) {
  const t = code(text);
  const names = new Set();
  const star = [];
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s+(?:default\b)/gm)) names.add("default");
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s+(?:async\s+)?function\s*\*?\s*([\w$]+)/gm)) names.add(m[1]);
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s+class\s+([\w$]+)/gm)) names.add(m[1]);
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s+(?:const|let|var)\s+([\w$]+)/gm)) names.add(m[1]);
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s+(?:const|let|var)\s*[{[]([^}\]]*)[}\]]/gm)) {
    for (const part of m[1].split(",")) { const n = part.split(":").pop().split("=")[0].trim().replace(/^\.\.\./, ""); if (n) names.add(n); }
  }
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s*\{([^}]*)\}(\s*from\s*(["'])([^"'\n]+)\3)?/gm)) {
    for (const part of m[1].split(",")) { const n = part.trim().split(/\s+as\s+/).pop()?.trim(); if (n) names.add(n); }
  }
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s*\*\s+as\s+([\w$]+)\s*from/gm)) names.add(m[1]);
  for (const m of t.matchAll(/(?:^|;)[ \t]*export\s*\*\s*from\s*(["'])([^"'\n]+)\1/gm)) star.push(m[2]);
  return { names, star, text: t };
}

/** Every import in a script: { spec, names, kind } (kind: "static" — its names must exist — or "dynamic"). */
function importsOf(text) {
  const t = code(text);
  const out = [];
  for (const m of t.matchAll(IMPORT_FROM)) out.push({ spec: m[3], names: importedNames(m[1]), kind: "static" });
  for (const m of t.matchAll(IMPORT_BARE)) out.push({ spec: m[2], names: [], kind: "static" });
  for (const m of t.matchAll(EXPORT_FROM)) out.push({ spec: m[3], names: reexportedNames(m[1]), kind: "static" });
  for (const m of t.matchAll(DYNAMIC)) {
    const line = t.slice(t.lastIndexOf("\n", m.index) + 1, m.index);
    if (!line.includes("//")) out.push({ spec: m[2], names: [], kind: "dynamic" });
  }
  return out;
}

/**
 * The file a specifier means, relative to the module folder ("scripts/x.mjs"), or null when it is another
 * package's, a URL or a bare name (not this module's to check).
 */
function resolveSpec(spec, fromRel, id) {
  const s = spec.replace(/[?#].*$/, "");
  if (s.startsWith("./") || s.startsWith("../")) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), s));
    return rel.startsWith("../") ? null : rel;
  }
  const own = id && new RegExp(`^/?modules/${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(.+)$`).exec(s);
  return own ? path.posix.normalize(own[1]) : null;
}

/**
 * Where a path is on disk, letter case and all: { ok } when it is there exactly, { actual } when only the case
 * differs (Windows would load it; the Forge and Linux would not), { dir } when it is a folder, else {}.
 */
function onDisk(root, rel, cache) {
  const list = dir => {
    if (!cache.has(dir)) { try { cache.set(dir, fs.readdirSync(dir, { withFileTypes: true })); } catch { cache.set(dir, null); } }
    return cache.get(dir);
  };
  let dir = root;
  const actual = [];
  const parts = rel.split("/").filter(Boolean);
  for (const [i, part] of parts.entries()) {
    const entries = list(dir);
    if (!entries) return {};
    const exact = entries.find(e => e.name === part);
    const loose = exact ?? entries.find(e => e.name.toLowerCase() === part.toLowerCase());
    if (!loose) return {};
    actual.push(loose.name);
    dir = path.join(dir, loose.name);
    if (i === parts.length - 1) {
      if (loose.isDirectory()) return { dir: true };
      return actual.join("/") === parts.join("/") ? { ok: true } : { actual: actual.join("/") };
    }
    if (!loose.isDirectory()) return {};
  }
  return {};
}

/**
 * What is wrong in a module folder, as a list (empty = fine):
 *   { kind: "missing", file, from }   a file module.json or a script needs is not there
 *   { kind: "case", file, actual, from }   it is there under other capital letters
 *   { kind: "folder", file, from }    the path is a folder
 *   { kind: "export", file, name, from }   from imports `name`, file does not export it
 *   { kind: "json", file, error }     module.json or a language file is not JSON
 * `from` is "module.json" or the file that imports it. `fatal`: Foundry would not load the module at all (a
 * script, an import, module.json itself). The rest — a stylesheet or a language file — leaves it running without
 * its look or its words (a free build may list a paid-only stylesheet on purpose): reported, never a stop.
 */
export function checkModule(dir) {
  const root = path.resolve(dir);
  const problems = [];
  // a game system (insane-kr) has system.json in its place
  const mfName = !fs.existsSync(path.join(root, "module.json")) && fs.existsSync(path.join(root, "system.json")) ? "system.json" : "module.json";
  let manifest;
  try { manifest = JSON.parse(readText(path.join(root, mfName))); } catch (err) {
    problems.push(fs.existsSync(path.join(root, mfName)) ? { kind: "json", file: mfName, error: err.message, fatal: true } : { kind: "missing", file: "module.json", from: "", fatal: true });
    return problems;
  }
  const id = typeof manifest?.id === "string" ? manifest.id : null;
  const cache = new Map();
  const seen = new Set();
  const exportCache = new Map();
  const relOf = p => norm(String(p ?? "")).replace(/^\.\//, "").replace(/^\//, "");

  /** Is the file there (reporting it if not)? Returns the path as it is on disk, or null. */
  const there = (rel, from, fatal = true) => {
    const at = onDisk(root, rel, cache);
    if (at.ok) return rel;
    if (at.actual) { problems.push({ kind: "case", file: rel, actual: at.actual, from, fatal }); return at.actual; }
    problems.push({ kind: at.dir ? "folder" : "missing", file: rel, from, fatal });
    return null;
  };
  const exportsAt = rel => {
    if (!exportCache.has(rel)) { try { exportCache.set(rel, exportsOf(readText(path.join(root, rel)))); } catch { exportCache.set(rel, null); } }
    return exportCache.get(rel);
  };
  /** Does rel export name (following export * from, within this module)? undefined when it can't tell. */
  const exportsName = (rel, name, trail = new Set()) => {
    if (trail.has(rel)) return false;
    trail.add(rel);
    const ex = exportsAt(rel);
    if (!ex) return undefined;
    if (ex.names.has(name)) return true;
    let unknown = false;
    for (const spec of ex.star) {
      const to = resolveSpec(spec, rel, id);
      if (!to) { unknown = true; continue; }
      const at = onDisk(root, to, cache);
      const real = at.ok ? to : at.actual;
      if (!real) continue;
      const r = exportsName(real, name, trail);
      if (r === true) return true;
      if (r === undefined) unknown = true;
    }
    if (unknown) return undefined;
    // `export const a = 1, b = 2` and other forms the patterns above skip: any export statement naming it
    return new RegExp(`(?:^|;)[ \\t]*export\\b[^;]*?\\b${name.replace(/\$/g, "\\$")}\\b`, "m").test(ex.text) ? true : false;
  };
  // optional: a dynamic import() — it does not stop the module from loading and is often tried on purpose
  // (Discord Table asks for the HUD's main.mjs in a try), so it is only followed when the file is there.
  const walk = (rel, from, optional = false) => {
    if (optional && !onDisk(root, rel, cache).ok) return;
    const real = there(rel, from);
    if (!real || seen.has(real) || !SCRIPT.test(real)) return;
    seen.add(real);
    let text;
    try { text = readText(path.join(root, real)); } catch { return; }
    for (const imp of importsOf(text)) {
      const to = resolveSpec(imp.spec, real, id);
      if (!to) continue;
      const before = problems.length;
      walk(to, real, imp.kind === "dynamic");
      if (imp.kind !== "static" || !imp.names.length || problems.length > before && problems.slice(before).some(p => p.file === to && p.kind !== "case")) continue;
      const target = onDisk(root, to, cache);
      const file = target.ok ? to : target.actual;
      if (!file || !SCRIPT.test(file)) continue;
      for (const name of imp.names) if (exportsName(file, name) === false) problems.push({ kind: "export", file, name, from: real, fatal: true });
    }
  };

  const list = key => (Array.isArray(manifest[key]) ? manifest[key] : []);
  for (const p of [...list("esmodules"), ...list("scripts")]) if (typeof p === "string") walk(relOf(p), mfName);
  for (const p of list("styles")) if (typeof p === "string") there(relOf(p), mfName, false);
  for (const lang of list("languages")) {
    if (typeof lang?.path !== "string") continue;
    const real = there(relOf(lang.path), mfName, false);
    if (!real) continue;
    try { JSON.parse(readText(path.join(root, real))); } catch (err) { problems.push({ kind: "json", file: real, error: err.message, fatal: false }); }
  }
  // the same problem once (two scripts importing one missing file: both are named)
  const key = p => `${p.kind}|${p.file}|${p.name ?? ""}`;
  const merged = new Map();
  for (const p of problems) {
    const k = key(p);
    if (!merged.has(k)) { merged.set(k, { ...p }); continue; }
    const m = merged.get(k);
    if (p.from && !m.from.split(", ").includes(p.from)) m.from += `, ${p.from}`;
    m.fatal ||= p.fatal;
  }
  return [...merged.values()];
}

/** One line a person reads. */
export function describeProblem(p) {
  const listed = p.from === "module.json" || p.from === "system.json";
  const by = listed ? ` (${p.from}에 적힘)` : p.from ? ` (${p.from}에서 불러옴)` : "";
  switch (p.kind) {
    case "missing": return `${p.file} 없음${by}`;
    case "folder": return `${p.file}는 파일이 아니라 폴더${by}`;
    case "case": return `${p.file} 대소문자가 다름 — 실제 이름 ${p.actual}${by}. Windows에서는 되지만 Forge·리눅스 서버에서는 안 켜짐`;
    case "export": return `${p.file}에 ${p.name === "default" ? "export default" : p.name}가 없음 (${p.from}에서 불러옴) — 옛 파일일 수 있음`;
    case "json": return `${p.file} JSON 오류: ${p.error}`;
    default: return `${p.file}: ${p.kind}`;
  }
}

/** The problems as lines for a message, at most `max` (then "외 N개"). */
export function problemLines(problems, max = 8) {
  const lines = problems.slice(0, max).map(describeProblem);
  if (problems.length > max) lines.push(`외 ${problems.length - max}개`);
  return lines;
}

/**
 * The stop message (fatal problems only), or null when there is none. `what`: the folder as a person knows it
 * (모듈, 무료판 …; a word ending in a consonant), `stopped`: what did not happen.
 */
export function filesError(problems, { what = "모듈", stopped = "멈췄습니다" } = {}) {
  const fatal = problems.filter(p => p.fatal);
  if (!fatal.length) return null;
  return `${what}이 불러오는 파일에 문제가 있어 ${stopped} — 이대로면 Foundry에서 모듈이 켜지지 않습니다:\n  ${problemLines(fatal).join("\n  ")}\n`
    + "  → 받은 zip이 이 폴더에 다 풀렸는지 보세요. 바뀐 파일만 든 zip은 그 전 zip들 위에 풀어야 합니다.";
}

/** Lines for what is wrong but does not stop the module (a stylesheet, a language file): shown, never a stop. */
export const warningLines = (problems, max = 8) => problemLines(problems.filter(p => !p.fatal), max);

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const dir = path.resolve(process.argv[2] ?? process.cwd());
  const problems = checkModule(dir);
  const fatal = problems.filter(p => p.fatal);
  if (!problems.length) console.log(`✓ ${path.basename(dir)}: 불러오는 파일이 다 있습니다.`);
  if (fatal.length) console.log(`✗ ${path.basename(dir)}: 이대로면 Foundry에서 안 켜짐\n  ${problemLines(fatal, 50).join("\n  ")}`);
  if (problems.length > fatal.length) console.log(`! ${path.basename(dir)}: 켜지기는 하지만\n  ${warningLines(problems, 50).join("\n  ")}`);
  process.exit(fatal.length ? 1 : 0);
}
export const CHECK_FILE = fileURLToPath(import.meta.url);
