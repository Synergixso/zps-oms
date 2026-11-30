/**
 * Static code audit (no dependencies): import cycles, unused exports, and domain entry points that take an actor but
 * never call an authorisation helper. Heuristic by design — every finding is checked by hand before it is acted on.
 *
 *   node scripts/code-audit.mjs            prints a JSON summary
 *   node scripts/code-audit.mjs --md FILE  also writes a Markdown report
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
})(SRC);
// Scripts and tests import domain code too: they count as users of an export (but are not themselves audited).
const consumers = [...files];
for (const d of ["scripts", "tests", "e2e"]) (function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mts|mjs)$/.test(e.name)) consumers.push(p);
  }
})(path.join(ROOT, d));
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");
const read = (p) => fs.readFileSync(p, "utf8");

function resolveImport(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, base.replace(/\.m?js$/, ".ts"), `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

// Graph of value imports (type-only imports cannot create runtime cycles).
const graph = new Map();
const importedNames = new Map(); // file -> Set of names imported from it by others
const IMPORT_RE = /import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
for (const f of consumers) {
  const src = read(f);
  const deps = new Set();
  for (const m of src.matchAll(IMPORT_RE)) {
    const target = resolveImport(f, m[3]);
    if (!target) continue;
    if (!m[1]) deps.add(target);
    const names = importedNames.get(target) ?? new Set();
    const braces = m[2].match(/\{([\s\S]*)\}/);
    if (braces) for (const n of braces[1].split(",")) { const name = n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim(); if (name) names.add(name); }
    if (/^\s*\*\s+as/.test(m[2])) names.add("*");
    const def = m[2].replace(/\{[\s\S]*\}/, "").replace(/,/g, "").trim();
    if (def && !def.startsWith("*")) names.add("default");
    importedNames.set(target, names);
  }
  for (const m of src.matchAll(/export\s+\*\s+from\s+["']([^"']+)["']/g)) { const t = resolveImport(f, m[1]); if (t) { deps.add(t); (importedNames.get(t) ?? importedNames.set(t, new Set()).get(t)).add("*"); } }
  for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) { const t = resolveImport(f, m[1]); if (t) (importedNames.get(t) ?? importedNames.set(t, new Set()).get(t)).add("*"); }
  graph.set(f, deps);
}

// Cycles (Tarjan SCC).
let index = 0; const stack = []; const on = new Set(); const idx = new Map(); const low = new Map(); const sccs = [];
function strong(v) {
  idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
  for (const w of graph.get(v) ?? []) {
    if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
    else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
  }
  if (low.get(v) === idx.get(v)) { const c = []; let w; do { w = stack.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) sccs.push(c.map(rel).sort()); }
}
for (const f of files) if (!idx.has(f)) strong(f); // cycles among application files only

// Unused exports (Next.js route files export framework names; those are skipped).
const FRAMEWORK = new Set(["default", "metadata", "dynamic", "revalidate", "generateMetadata", "GET", "POST", "PUT", "DELETE", "PATCH", "runtime", "viewport", "generateStaticParams", "register", "config", "middleware", "proxy"]);
const unused = [];
for (const f of files) {
  const src = read(f);
  const used = importedNames.get(f) ?? new Set();
  if (used.has("*")) continue;
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g)) {
    const name = m[1];
    if (FRAMEWORK.has(name) || used.has(name)) continue;
    // Used inside its own file is fine for types; report only names not referenced elsewhere at all.
    const occurrences = (src.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length;
    unused.push({ file: rel(f), name, usedLocally: occurrences > 1 });
  }
}

// Domain entry points that take an actor but call no authorisation helper.
// Recognised guards: permission/authority helpers; office-held checks (authority comes from the office); and any call
// that passes the actor on to another function (a guarded getter or resolver, which authorises and 404s out of scope).
const AUTH_HELPERS = /\b(require[A-Z][A-Za-z]*|assert[A-Z][A-Za-z]*|authorityFor|loadOr404|scopeOf|canSee[A-Za-z]*|inScope|visibleUnits|hasPermission|checkScope|keepsRecruitRegister|isPlatformOwner|ensure[A-Z][A-Za-z]*|officesHeld|portfolioOffices|heldOffice|scopeFor|unitsFor|unitFilter|mprScope|can)\b|\b[A-Za-z]+\(db, actor\b/;
// Functions whose queries are bound to the actor's own id are self-scoped by construction.
const SELF_SCOPED = /actor\.userId/;
const unguarded = [];
for (const f of files.filter((x) => rel(x).startsWith("src/server/domain/"))) {
  const src = read(f);
  const re = /export\s+async\s+function\s+([A-Za-z0-9_]+)\s*\(\s*db\s*:\s*DB\s*,\s*actor\s*:\s*Actor/g;
  for (const m of src.matchAll(re)) {
    // Body: from the match to the next top-level "\n}" .
    const start = m.index; const end = src.indexOf("\n}\n", start);
    const body = src.slice(start, end > 0 ? end : undefined);
    const inner = body.slice(body.indexOf("{"));
    if (!AUTH_HELPERS.test(inner) && !SELF_SCOPED.test(inner)) unguarded.push({ file: rel(f), fn: m[1] });
  }
}

const sizes = files.map((f) => ({ file: rel(f), lines: read(f).split("\n").length })).sort((a, b) => b.lines - a.lines);
const summary = { files: files.length, lines: sizes.reduce((a, s) => a + s.lines, 0), cycles: sccs, unusedExports: unused.filter((u) => !u.usedLocally).length, unusedButLocal: unused.filter((u) => u.usedLocally).length, unguardedDomainFunctions: unguarded, largest: sizes.slice(0, 12) };
console.log(JSON.stringify(summary, null, 2));
const mdAt = process.argv.indexOf("--md");
if (mdAt > 0) {
  const md = ["# Static code audit", "", `Generated by \`node scripts/code-audit.mjs\` on ${new Date().toISOString()}. Heuristic: each finding was reviewed by hand (see the audit report).`, "",
    `- Source files: ${summary.files}; lines: ${summary.lines}`, `- Import cycles (value imports): ${sccs.length}`, `- Exports not imported anywhere and not used in their own file: ${summary.unusedExports}`,
    `- Exports used only inside their own file (could be made private): ${summary.unusedButLocal}`, `- Domain functions taking an actor with no recognised authorisation helper: ${unguarded.length}`, "",
    "## Import cycles", "", ...(sccs.length ? sccs.map((c) => `- ${c.join(" ⇄ ")}`) : ["None."]), "",
    "## Domain functions without a recognised authorisation helper", "", ...(unguarded.length ? unguarded.map((u) => `- \`${u.file}\` · \`${u.fn}\``) : ["None."]), "",
    "## Exports not imported anywhere", "", ...unused.filter((u) => !u.usedLocally).map((u) => `- \`${u.file}\` · \`${u.name}\``), "",
    "## Largest source files", "", "| File | Lines |", "|---|--:|", ...sizes.slice(0, 20).map((s) => `| \`${s.file}\` | ${s.lines} |`), ""];
  fs.writeFileSync(process.argv[mdAt + 1], md.join("\n"), "utf8");
}
