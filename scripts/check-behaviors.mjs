// Guards the behavior units' docs apps: scriptc must compile everything under
// packages/tui statically. App-side dynamic code is allowed, and reported.
//
//   node scripts/check-behaviors.mjs            fail on a new library site
//   node scripts/check-behaviors.mjs --update   print the current site keys
//
// A site is one dynamic-tier statement in the scriptc sources of packages/tui,
// keyed by its file and kind so line moves and compiler hashes don't matter.

import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SNIPPETS = join(ROOT, "apps/docs/snippets")
const SCRIPTC = join(ROOT, "node_modules/.bin/scriptc")

// Sites that exist today and are being removed by their own changes. Each key
// is "<path under packages/tui> <kind>"; remove an entry once it is gone.
// Transitional: the resize getter, the focus trap and the press comparison
// have their own changes in flight.
const KNOWN = new Set([
  "packages/tui/scriptc/behaviors/press.ts ScalarEq",
  "packages/tui/scriptc/behaviors/resize.ts class",
  "packages/tui/scriptc/behaviors/popup.ts class",
])

function run(args) {
  return spawnSync(SCRIPTC, args, { cwd: ROOT, encoding: "utf8" })
}

function siteKey(line) {
  const path = line.match(/packages\/tui\/scriptc\/[\w./-]+\.ts/)
  const token = line.match(/%?dyn[\w.]*/)
  if (!path || !token) {
    return null
  }
  const kind = token[0].replace(/^%?dyn\.?/, "").split(".")[0] || "dyn"
  return `${path[0]} ${kind}`
}

/** The dynamic-tier lines of a coverage report that name packages/tui. */
function librarySites(output) {
  const start = output.indexOf("dynamic tier   (tier assignment")
  if (start < 0) {
    return []
  }
  const rest = output.indexOf("runtime-optional slots", start)
  const section = output.slice(start, rest < 0 ? output.length : rest)
  const lines = section.split("\n")
  const end = lines.findIndex((line) => line.includes("demotion requests"))
  const sites = []
  for (const line of end < 0 ? lines : lines.slice(0, end)) {
    if (line.includes("packages/tui/") && /dyn/.test(line)) {
      const key = siteKey(line)
      if (key) {
        sites.push({ key, line: line.trim() })
      }
    }
  }
  return sites
}

const update = process.argv.includes("--update")
const files = readdirSync(SNIPPETS)
  .filter((name) => /^behaviors-.*\.ts$/.test(name))
  .toSorted()
const found = []
const unexpected = []
for (const name of files) {
  const file = join(SNIPPETS, name)
  const report = run(["coverage", file, "--print=diagnostics"])
  if (report.status !== 0) {
    console.error(`${name}: scriptc coverage failed\n${report.stdout}${report.stderr}`)
    process.exit(1)
  }
  let dynamic = 0
  try {
    dynamic = JSON.parse(report.stdout).stats.statementsDynamic
  } catch {
    console.error(`${name}: could not read scriptc's report\n${report.stdout}`)
    process.exit(1)
  }
  if (dynamic === 0) {
    continue
  }
  const explain = run(["coverage", file, "--explain-dynamic"])
  for (const site of librarySites(explain.stdout + explain.stderr)) {
    found.push({ file: name, ...site })
    if (!update && !KNOWN.has(site.key)) {
      unexpected.push({ file: name, ...site })
    }
  }
}

if (update) {
  for (const key of [...new Set(found.map((site) => site.key))].toSorted()) {
    console.log(key)
  }
  process.exit(0)
}

if (unexpected.length > 0) {
  console.error("behavior units compiled in scriptc's dynamic tier:")
  for (const site of unexpected) {
    console.error(`  ${site.file}: ${site.line}`)
  }
  console.error(
    "\nKeep packages/tui static: no accessors in annotated literals, no `unknown` comparisons.",
  )
  process.exit(1)
}

const printed = new Set()
for (const site of found) {
  if (printed.has(site.key)) {
    continue
  }
  printed.add(site.key)
  console.log(`known: ${site.key} (${site.file})`)
}
console.log(`Checked ${files.length} behavior snippets; every packages/tui site is known.`)
