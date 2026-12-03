#!/usr/bin/env node
/**
 * Guards CSS Modules across `app/` and `components/`:
 * Ensures global class names written as plain string literals in JSX are not
 * accidentally styled inside any `*.module.css` without `:global(...)`.
 *
 * Usage: node scripts/check-css-modules.mjs   (exit 1 on violations)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];

function walk(dir, extRe, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, extRe, out);
    else if (extRe.test(entry)) out.push(full);
  }
  return out;
}

const tsxFiles = [
  ...walk(join(root, "components"), /\.(tsx|jsx)$/),
  ...walk(join(root, "app"), /\.(tsx|jsx)$/),
];

const literalClasses = new Set();
const moduleAccesses = new Set();
for (const file of tsxFiles) {
  const source = readFileSync(file, "utf8");
  for (const match of source.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)) {
    const raw = match[1] ?? match[2] ?? "";
    for (const token of raw.split(/[\s${}?:()|]+/)) {
      const name = token.trim();
      if (/^[a-z][a-z0-9-]{2,}$/.test(name)) literalClasses.add(name);
    }
  }
  for (const match of source.matchAll(/\b[A-Za-z_][\w]*\.([A-Za-z_][\w]*)/g)) {
    moduleAccesses.add(match[1]);
  }
}
const globalClasses = new Set([...literalClasses].filter((name) => !moduleAccesses.has(name)));

const cssFiles = [
  ...walk(join(root, "components"), /\.module\.css$/),
  ...walk(join(root, "app"), /\.module\.css$/),
];

function stripGlobals(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/:global\([^)]*\)/g, " ");
}

for (const file of cssFiles) {
  const css = stripGlobals(readFileSync(file, "utf8"));
  const selectorSource = css.replace(/\{[^}]*\}/g, " ");
  const seen = new Set();
  for (const match of selectorSource.matchAll(/\.([a-zA-Z][\w-]*)/g)) {
    const name = match[1];
    if (!globalClasses.has(name) || seen.has(name)) continue;
    seen.add(name);
    problems.push(`${relative(root, file)}: ".${name}" is a global class used in JSX — write :global(.${name}) in the module`);
  }
}

if (problems.length) {
  console.error(`CSS module check failed (${problems.length}):`);
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}
console.log(`CSS module check passed (${cssFiles.length} modules, ${globalClasses.size} global classes).`);
