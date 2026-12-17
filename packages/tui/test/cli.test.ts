import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"
import { createTestApp } from "../src/app/app.ts"
import { listExamples } from "../src/cli/examples.ts"
import { examplesDirectory } from "../src/cli/files.ts"
import { createLauncher, runLauncher } from "../src/cli/launcher.ts"
import { restoreBytes } from "../src/cli/run-native.ts"

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, "..")
const repositoryRoot = resolve(packageRoot, "..", "..")
const bin = join(packageRoot, "bin", "tui.js")
const packageVersion = (
  JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version: string }
).version
const root = mkdtempSync(join(tmpdir(), "tui-cli-"))

after(() => rmSync(root, { recursive: true, force: true }))

function cli(args: readonly string[], cwd = root) {
  return spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", timeout: 60000 })
}

function exampleList() {
  const directory = examplesDirectory()
  assert.ok(directory, "the examples directory is missing")
  return listExamples(directory)
}

/** A `node_modules` with this package's sources, as `npm install` would put the real package. */
function installShim(directory: string) {
  const modules = join(directory, "node_modules")
  const tui = join(modules, "tui")
  const target = join(tui, "src")
  mkdirSync(tui, { recursive: true })
  writeFileSync(
    join(tui, "package.json"),
    JSON.stringify(
      {
        name: "tui",
        type: "module",
        scriptc: { source: true },
        exports: {
          ".": {
            scriptc: "./src/index.ts",
            types: "./src/index.ts",
            import: "./src/index.ts",
            default: "./src/index.ts",
          },
          "./agent": {
            scriptc: "./src/agent/index.ts",
            types: "./src/agent/index.ts",
            import: "./src/agent/index.ts",
            default: "./src/agent/index.ts",
          },
          "./prompt": {
            scriptc: "./src/prompt/prompt.ts",
            types: "./src/prompt/prompt.ts",
            import: "./src/prompt/prompt.ts",
            default: "./src/prompt/prompt.ts",
          },
        },
      },
      null,
      2,
    ),
  )
  symlinkSync(join(packageRoot, "src"), target, "dir")
  mkdirSync(join(modules, "@scriptc"), { recursive: true })
  symlinkSync(
    join(repositoryRoot, "node_modules", "@scriptc", "types"),
    join(modules, "@scriptc", "types"),
    "dir",
  )
  mkdirSync(join(modules, ".bin"), { recursive: true })
  symlinkSync(join(repositoryRoot, "node_modules", "scriptc"), join(modules, "scriptc"), "dir")
  symlinkSync(
    join(repositoryRoot, "node_modules", "scriptc", "launcher.mjs"),
    join(modules, ".bin", "scriptc"),
    "file",
  )
}

test("init writes app.ts and package.json", () => {
  const directory = join(root, "fresh")
  const result = cli(["init", directory])
  assert.equal(result.status, 0, result.stderr)
  const app = readFileSync(join(directory, "app.ts"), "utf8")
  assert.match(app, /from "tui"/)
  assert.match(app, /runApp\(/)
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
    type?: string
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  assert.equal(manifest.type, "module")
  assert.match(manifest.scripts?.dev ?? "", /node app\.ts/)
  assert.match(manifest.scripts?.build ?? "", /tui build/)
  assert.match(manifest.scripts?.check ?? "", /tui check/)
  assert.match(manifest.scripts?.start ?? "", /tui run/)
  assert.equal(manifest.dependencies?.tui, `^${packageVersion}`)
  // scriptc comes with tui, so the project never installs it itself.
  assert.equal(manifest.devDependencies?.scriptc, undefined)
  assert.match(result.stdout, /npm install/)
})

test("the parent's restore gives a stopped app's cursor shape back", () => {
  assert.equal(restoreBytes(true), restoreBytes(false) + "\x1b[0 q", "the shape reset ends it")
  assert.equal(restoreBytes(false).includes(" q"), false, "a child that restored itself needs none")
})

test("init refuses to overwrite an existing file", () => {
  const directory = join(root, "existing")
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "app.ts"), "const kept = true\n")
  const result = cli(["init", directory])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /refusing to overwrite/)
  assert.equal(readFileSync(join(directory, "app.ts"), "utf8"), "const kept = true\n")
  assert.equal(existsSync(join(directory, "package.json")), false)
})

test("--help lists the commands", () => {
  const result = cli(["--help"])
  assert.equal(result.status, 0)
  for (const name of ["init", "build", "run", "check", "doctor", "examples", "<example>"]) {
    assert.match(result.stdout, new RegExp(name.replace(/[<>]/g, "\\$&")))
  }
  assert.match(result.stdout, /--version/)
})

test("a command has its own help", () => {
  const build = cli(["build", "--help"])
  assert.equal(build.status, 0)
  assert.match(build.stdout, /--no-strip/)
  assert.doesNotMatch(build.stdout, /Choose an example/)
  const init = cli(["init", "--help"])
  assert.equal(init.status, 0)
  assert.match(init.stdout, /--example/)
})

test("--version prints the package version", () => {
  const result = cli(["--version"])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /^tui \d+\.\d+\.\d+\n$/)
})

test("init --example copies an example", () => {
  const directory = join(root, "from-example")
  const result = cli(["init", directory, "--example", "hello"])
  assert.equal(result.status, 0, result.stderr)
  const app = readFileSync(join(directory, "app.ts"), "utf8")
  assert.match(app, /ScrollArea/)
  assert.match(app, /from "tui"/)
  assert.doesNotMatch(app, /\.\.\/packages/)
  assert.ok(existsSync(join(directory, "package.json")))
})

test("init --example refuses an unknown name", () => {
  const directory = join(root, "unknown-example")
  const result = cli(["init", directory, "--example", "nope"])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /no example named "nope"/)
  assert.equal(existsSync(directory), false)
})

test("tui <example> runs one directly", () => {
  const result = cli(["agent"])
  assert.equal(result.status, 0, result.stderr)
  const parsed = JSON.parse(result.stdout) as { ok?: boolean }
  assert.equal(parsed.ok, true)
})

test("an unknown example name fails", () => {
  const result = cli(["nope"])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /unknown command or example "nope"/)
})

test("npx tui without a terminal prints the examples", () => {
  const result = cli([])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^tui examples\n\nGraphics\n {2}earth +A lit Earth/)
  assert.match(result.stdout, /\nApps\n/)
  assert.match(result.stdout, /\n {2}hello +A chat with an input/)
  assert.doesNotMatch(result.stdout, /\x1b/)
  assert.match(result.stdout, /npx tui <name>/)
})

test("the launcher lists examples and picks one", () => {
  const examples = exampleList()
  const launcher = createLauncher(examples)
  const app = createTestApp({
    columns: 120,
    rows: 50,
    view: launcher.view,
    keys: launcher.keys,
  })
  const screen = app.screen().join("\n")
  assert.match(screen, /Hello +The smallest chat/)
  assert.match(screen, /A lit Earth with clouds, city lights/)
  app.press("down")
  app.press("enter")
  assert.equal(launcher.result(), examples[1]?.name)
})

test("the launcher quits with q", () => {
  const launcher = createLauncher(exampleList())
  const app = createTestApp({ columns: 80, rows: 20, view: launcher.view, keys: launcher.keys })
  app.press("q")
  assert.equal(launcher.result(), null)
})

test("the launcher runs a chosen example and returns to the list", async () => {
  const events: string[] = []
  let mounts = 0
  await runLauncher(
    exampleList(),
    async () => {
      mounts++
      events.push(`mount ${mounts}`)
      return mounts === 1 ? "hello" : null
    },
    async (name) => {
      events.push(`run ${name}`)
    },
  )
  assert.deepEqual(events, ["mount 1", "run hello", "mount 2"])
})

test("the generated app runs on Node.js", () => {
  const directory = join(root, "node-run")
  const result = cli(["init", directory])
  assert.equal(result.status, 0, result.stderr)
  installShim(directory)
  const run = spawnSync(process.execPath, ["app.ts"], {
    cwd: directory,
    input: "\x03",
    encoding: "utf8",
    timeout: 30000,
  })
  assert.equal(run.status, 130, run.stderr)
  assert.match(run.stdout, /Hello from tui/)
})

const hasClang = spawnSync("clang", ["--version"]).status === 0
const hasLinker =
  process.platform === "darwin" ||
  spawnSync("ld.lld", ["--version"]).status === 0 ||
  spawnSync("ld", ["--version"]).status === 0

test("the generated app builds with npx scriptc build", { skip: !(hasClang && hasLinker) }, () => {
  const directory = join(root, "native-build")
  const result = cli(["init", directory])
  assert.equal(result.status, 0, result.stderr)
  installShim(directory)
  const npx = process.platform === "win32" ? "npx.cmd" : "npx"
  const build = spawnSync(npx, ["--no-install", "scriptc", "build", "app.ts", "-o", "app"], {
    cwd: directory,
    encoding: "utf8",
    timeout: 240000,
  })
  assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`)
  const binary = join(directory, "app")
  assert.ok(existsSync(binary), "scriptc wrote no executable")
  assert.notEqual(statSync(binary).mode & 0o111, 0)
})
