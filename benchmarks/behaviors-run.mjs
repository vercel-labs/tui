// Runs benchmarks/behaviors.ts on Node.js and as a scriptc build, and fails when the screens
// they draw differ. `pnpm bench:behaviors`.

import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const build = join(root, "build")
const target = join(build, "behaviors-bench")
const native = process.platform === "win32" ? `${target}.exe` : target
const scriptc = join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "scriptc.cmd" : "scriptc",
)

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" })
  process.stdout.write(result.stdout ?? "")
  process.stderr.write(result.stderr ?? "")
  if (result.status !== 0) {
    console.error(`bench:behaviors: ${command} exited ${result.status}`)
    process.exit(1)
  }
  return String(result.stdout)
}

function digests(output) {
  const lines = []
  let inside = false
  for (const line of output.split("\n")) {
    if (line.startsWith("## screen digests")) {
      inside = true
      continue
    }
    if (inside && line.startsWith("## ")) {
      break
    }
    const match = /^(.*?)\s{2,}([0-9a-f]{8})$/.exec(line)
    if (inside && match) {
      lines.push({ label: match[1].trim(), digest: match[2] })
    }
  }
  return lines
}

mkdirSync(build, { recursive: true })
const nodeOutput = run(process.execPath, ["benchmarks/behaviors.ts"])
run(scriptc, ["build", "benchmarks/behaviors.ts", "-o", target])
const nativeOutput = run(native, ["--native"])

const fromNode = digests(nodeOutput)
const fromNative = digests(nativeOutput)
let failed = false
if (fromNode.length === 0 || fromNode.length !== fromNative.length) {
  console.error(
    `bench:behaviors: expected the same screen digests, got ${fromNode.length} from Node.js and ${fromNative.length} from scriptc`,
  )
  failed = true
}
const count = Math.min(fromNode.length, fromNative.length)
for (let index = 0; index < count; index++) {
  const nodeRow = fromNode[index]
  const nativeRow = fromNative[index]
  if (nodeRow.label !== nativeRow.label || nodeRow.digest !== nativeRow.digest) {
    console.error(
      `bench:behaviors: screen differs for "${nodeRow.label}": Node.js ${nodeRow.digest}, scriptc ${nativeRow.digest}`,
    )
    failed = true
  }
}
if (failed) {
  process.exit(1)
}
console.log(`\n${count} screen digests match between Node.js and scriptc.`)
