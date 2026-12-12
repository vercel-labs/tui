import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
const scriptc = join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "scriptc.cmd" : "scriptc",
)
const compiler = process.env.CC || "clang"

function works(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" })
  return result.status === 0
}

// A native build needs scriptc and a C compiler; without them there is nothing to check here.
const skip = !works(scriptc, ["--version"])
  ? "scriptc is not installed"
  : !works(compiler, ["--version"])
    ? `${compiler} is not installed`
    : false

test("native startup builds a drag and a resize", { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), "tui-native-"))
  try {
    const binary = join(directory, process.platform === "win32" ? "startup.exe" : "startup")
    const fixture = join(root, "packages/tui/test/fixtures/behaviors-startup.ts")
    const build = spawnSync(scriptc, ["build", fixture, "-o", binary, "--strict"], {
      cwd: root,
      encoding: "utf8",
    })
    assert.equal(build.status, 0, `${build.stdout}${build.stderr}`)
    const run = spawnSync(binary, [], { cwd: root, encoding: "utf8", timeout: 20000 })
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`)
    assert.equal(run.stdout.trim(), "drag idle, resize 3 wide")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
