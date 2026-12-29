import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, resolve } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"
import { typecheckCommand } from "../src/cli/check.ts"
import { scaffold } from "../src/cli/init.ts"
import { doctorReport, programVersion } from "../src/cli/doctor.ts"
import { outputWriter } from "../src/cli/text.ts"
import { findScriptc, SCRIPTC_VERSION } from "../src/cli/scriptc.ts"

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, "..")
const repositoryRoot = resolve(packageRoot, "..", "..")
const bin = join(packageRoot, "bin", "tui.js")
const root = mkdtempSync(join(tmpdir(), "tui-commands-"))
const posix = process.platform !== "win32"
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/
// What a command output may keep: newlines and tabs, nothing else a terminal acts on.
const LINE_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/

after(() => rmSync(root, { recursive: true, force: true }))

type RunOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  input?: string
  timeout?: number
}

function environment(overrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  delete env.TUI_SCRIPTC
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete env[key]
    } else {
      env[key] = value
    }
  }
  return env
}

function cli(args: readonly string[], options: RunOptions = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: options.cwd ?? root,
    env: environment(options.env),
    encoding: "utf8",
    input: options.input,
    timeout: options.timeout ?? 60000,
  })
}

function project(name: string, files: Record<string, string> = { "app.ts": "export {}\n" }) {
  const directory = join(root, name)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }, null, 2))
  for (const [path, text] of Object.entries(files)) {
    const target = join(directory, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
  return directory
}

/** A scriptc that records how it was called, and writes a program that prints its arguments. */
function fakeScriptc() {
  const directory = join(root, "fake-scriptc")
  mkdirSync(directory, { recursive: true })
  const log = join(directory, "calls.json")
  const file = join(directory, "scriptc.mjs")
  writeFileSync(
    file,
    `#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
const args = process.argv.slice(2)
const log = process.env.FAKE_SCRIPTC_LOG
if (log) {
  const calls = existsSync(log) ? JSON.parse(readFileSync(log, "utf8")) : []
  calls.push({
    args,
    target: process.env.SCRIPTC_TARGET ?? null,
    nodeOptions: process.env.NODE_OPTIONS ?? null,
  })
  writeFileSync(log, JSON.stringify(calls))
}
if (args[0] === "--version") {
  console.log("0.6.0")
  process.exit(0)
}
if (args[0] === "build" && process.env.FAKE_SCRIPTC_PLANT) {
  const plant = process.env.FAKE_SCRIPTC_PLANT
  mkdirSync(dirname(plant), { recursive: true })
  try {
    unlinkSync(plant)
  } catch {}
  symlinkSync(process.env.FAKE_SCRIPTC_PLANT_TARGET, plant)
}
if (args[0] === "build" && process.env.FAKE_SCRIPTC_OUT === "1") {
  const out = args[args.indexOf("-o") + 1]
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, "#!/bin/sh\\nprintf '%s\\\\n' \\"$@\\"\\nexit 7\\n")
  chmodSync(out, 0o755)
}
if (process.env.FAKE_SCRIPTC_ECHO) {
  process.stdout.write(process.env.FAKE_SCRIPTC_ECHO)
  process.stderr.write(process.env.FAKE_SCRIPTC_ECHO)
}
process.exit(Number(process.env.FAKE_SCRIPTC_EXIT ?? "0"))
`,
  )
  if (posix) {
    chmodSync(file, 0o755)
  }
  return { file, log }
}

function calls(log: string) {
  return JSON.parse(readFileSync(log, "utf8")) as {
    args: string[]
    target: string | null
    nodeOptions: string | null
  }[]
}

const fake = fakeScriptc()
const fakeEnv = { TUI_SCRIPTC: fake.file, FAKE_SCRIPTC_LOG: fake.log }

test("build maps to scriptc build with release defaults", { skip: !posix }, () => {
  const directory = project("build-default")
  const result = cli(["build", "app.ts"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 0, result.stderr)
  const call = calls(fake.log).at(-1)
  assert.deepEqual(call?.args, [
    "build",
    "app.ts",
    "-o",
    "./app",
    "--no-keep-llvm",
    "--optimization",
    "release",
    "--strip",
    "--define",
    'process.env.NODE_ENV="production"',
  ])
  assert.match(call?.nodeOptions ?? "", /--max-old-space-size=\d+/)
})

test("build names a project entry without its control characters", { skip: !posix }, () => {
  const directory = project("build-control")
  writeFileSync(join(directory, "ap\u001bp.ts"), "export {}\n")
  const result = cli(["build", "ap\u001bp.ts"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stderr, CONTROL)
  assert.match(result.stderr, /Building app\.ts to \.\/app\b/)
})

test("build keeps control characters out of the compiler's output", { skip: !posix }, () => {
  const directory = project("build-output-control")
  const echoed = "path \u001b]8;;http://evil\u0007link\u001b]8;;\u0007\u009b2J\tdone\n"
  const result = cli(["build", "app.ts"], {
    cwd: directory,
    env: { ...fakeEnv, FAKE_SCRIPTC_ECHO: echoed },
  })
  assert.equal(result.status, 0)
  assert.equal(result.stdout, "path link2J\tdone\n")
  assert.doesNotMatch(result.stderr, LINE_CONTROL)
  assert.match(result.stderr, /\tdone\n$/)
})

test(
  "build --json keeps a compiler value's control characters as escapes",
  { skip: !posix },
  () => {
    const directory = project("build-json-control")
    const diagnostics = { file: "a\u009b.ts", message: "bad\u007fdel" }
    const result = cli(["build", "app.ts", "--json"], {
      cwd: directory,
      env: { ...fakeEnv, FAKE_SCRIPTC_ECHO: `${JSON.stringify(diagnostics)}\n` },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, LINE_CONTROL)
    assert.deepEqual(JSON.parse(result.stdout), diagnostics)
  },
)

test(
  "build on a terminal keeps a filename's escape sequences out of the output",
  { skip: !posix },
  () => {
    const directory = project("build-terminal-control")
    const echoed = "hiding \u001b[8msecret\u001b[0m and \u001b[31mred\u001b[0m\n"
    if (spawnSync("script", ["--version"]).status !== 0) {
      return
    }
    const result = spawnSync(
      "script",
      ["-qec", `"${process.execPath}" "${bin}" build app.ts`, "/dev/null"],
      {
        cwd: directory,
        env: environment({ ...fakeEnv, FAKE_SCRIPTC_ECHO: echoed }),
        encoding: "utf8",
        timeout: 60000,
      },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, /\u001b/)
    assert.match(result.stdout, /hiding secret and red/)
  },
)

test("build passes dev, speed, size, strip, defines, and json", { skip: !posix }, () => {
  const directory = project("build-flags")
  const dev = cli(
    [
      "build",
      "--dev",
      "--no-strip",
      "-o",
      "dist/app",
      "--define",
      "GREETING=hello",
      "--define",
      'NAMED="quoted"',
      "--json",
    ],
    { cwd: directory, env: fakeEnv },
  )
  assert.equal(dev.status, 0, dev.stderr)
  const args = calls(fake.log).at(-1)?.args ?? []
  assert.ok(args.includes("--optimization"))
  assert.equal(args[args.indexOf("--optimization") + 1], "dev")
  assert.ok(!args.includes("--strip"))
  assert.ok(args.includes("--print=diagnostics"))
  assert.equal(args[args.indexOf("-o") + 1], "dist/app")
  assert.ok(args.includes('process.env.NODE_ENV="development"'))
  assert.ok(args.includes('GREETING="hello"'))
  assert.ok(args.includes('NAMED="quoted"'))

  const speed = cli(["build", "--speed"], { cwd: directory, env: fakeEnv })
  assert.equal(speed.status, 0, speed.stderr)
  const speedArgs = calls(fake.log).at(-1)?.args ?? []
  assert.equal(speedArgs[speedArgs.indexOf("--optimization") + 1], "speed")
  assert.ok(speedArgs.includes("--strip"))

  const size = cli(["build", "--size"], { cwd: directory, env: fakeEnv })
  assert.equal(size.status, 0, size.stderr)
  const sizeArgs = calls(fake.log).at(-1)?.args ?? []
  assert.equal(sizeArgs[sizeArgs.indexOf("--optimization") + 1], "release")
})

test("build refuses two optimization modes", { skip: !posix }, () => {
  const directory = project("build-conflict")
  const result = cli(["build", "--dev", "--release"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /choose one of --release, --dev, --speed, and --size/)
})

test("build adds .exe to an explicit output for a Windows target", { skip: !posix }, () => {
  const directory = project("build-windows")
  const result = cli(["build", "-o", "custom", "--target", "x86_64-windows-gnu"], {
    cwd: directory,
    env: fakeEnv,
  })
  assert.equal(result.status, 0, result.stderr)
  const call = calls(fake.log).at(-1)
  assert.equal(call?.args[call.args.indexOf("-o") + 1], "custom.exe")
  assert.equal(call?.target, "x86_64-windows-gnu")
})

test("build refuses --static for a non-Linux target", { skip: !posix }, () => {
  const directory = project("build-static")
  const result = cli(["build", "--static", "--target", "aarch64-apple-darwin"], {
    cwd: directory,
    env: fakeEnv,
  })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /--static is only supported for Linux targets/)
})

test("build finds src/index.ts when no entry is given", { skip: !posix }, () => {
  const directory = project("build-entry", { "src/index.ts": "export {}\n" })
  const result = cli(["build"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 0, result.stderr)
  const args = calls(fake.log).at(-1)?.args ?? []
  assert.equal(args[1], "src/index.ts")
  assert.equal(args[args.indexOf("-o") + 1], "./index")
})

test(
  "build explains a missing entry, and builds a project with no module type",
  { skip: !posix },
  () => {
    const empty = project("build-empty", {})
    const missing = cli(["build"], { cwd: empty, env: fakeEnv })
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /could not find an entry file/)

    const commonjs = join(root, "build-commonjs")
    mkdirSync(commonjs, { recursive: true })
    writeFileSync(join(commonjs, "package.json"), "{}\n")
    writeFileSync(join(commonjs, "app.ts"), "export {}\n")
    const plain = cli(["build"], { cwd: commonjs, env: fakeEnv })
    assert.equal(plain.status, 0, plain.stderr)
  },
)

test(
  "a package.json that declares CommonJS names the one line that fixes it",
  { skip: !posix },
  () => {
    const directory = join(root, "build-commonjs-declared")
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, "package.json"), '{"type": "commonjs"}\n')
    writeFileSync(join(directory, "app.ts"), "export {}\n")
    for (const command of ["build", "run", "check"]) {
      const result = cli([command], { cwd: directory, env: fakeEnv })
      assert.equal(result.status, 1, `${command}: ${result.stderr}`)
      assert.match(
        result.stderr,
        /package\.json sets "type": "commonjs", so Node and scriptc read app\.ts as CommonJS\. Set "type": "module" or remove that field\./,
      )
    }
    // An ESM entry needs no change.
    writeFileSync(join(directory, "app.mts"), "export {}\n")
    const mts = cli(["build", "app.mts"], { cwd: directory, env: fakeEnv })
    assert.equal(mts.status, 0, mts.stderr)

    const report = doctorReport(directory, environment({ ...fakeEnv }))
    const check = report.checks.find((candidate) => candidate.name === "project")
    assert.equal(check?.ok, false)
    assert.match(check?.detail ?? "", /sets "type": "commonjs"/)

    // A project that does not declare a module type is in order.
    writeFileSync(join(directory, "package.json"), "{}\n")
    const fixed = doctorReport(directory, environment({ ...fakeEnv }))
    const entryCheck = fixed.checks.find((candidate) => candidate.name === "project")
    assert.equal(entryCheck?.ok, true, entryCheck?.detail ?? "")
  },
)

test("run and check do not require a module type", { skip: !posix }, () => {
  const directory = join(root, "run-commonjs")
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "package.json"), "{}\n")
  writeFileSync(join(directory, "app.ts"), "export {}\n")
  const run = cli(["run"], { cwd: directory, env: { ...fakeEnv, FAKE_SCRIPTC_OUT: "1" } })
  assert.equal(run.status, 7, run.stderr)
  const check = cli(["check"], { cwd: directory, env: fakeEnv })
  assert.equal(check.status, 0, check.stderr)
})

test("check reports fully static coverage for tui, including unreached Select helpers", () => {
  const directory = project("check-static", { "app.ts": 'import "tui"\n' })
  const modules = join(directory, "node_modules")
  mkdirSync(modules)
  symlinkSync(packageRoot, join(modules, "tui"), "junction")

  const result = cli(["check", "--json"], { cwd: directory })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const { stats, diagnostics } = JSON.parse(result.stdout)
  assert.ok(stats.statementsTotal > 0)
  assert.equal(stats.statementsStatic, stats.statementsTotal, JSON.stringify(diagnostics))
})

test("check maps to scriptc coverage", { skip: !posix }, () => {
  const directory = project("check")
  const plain = cli(["check", "app.ts"], { cwd: directory, env: fakeEnv })
  assert.equal(plain.status, 0, plain.stderr)
  assert.deepEqual(calls(fake.log).at(-1)?.args, ["coverage", "app.ts", "--fail-on", "blockers"])

  const strict = cli(["check", "--strict", "--json", "--explain-dynamic", "--define", "FLAG=1"], {
    cwd: directory,
    env: fakeEnv,
  })
  assert.equal(strict.status, 0, strict.stderr)
  assert.deepEqual(calls(fake.log).at(-1)?.args, [
    "coverage",
    "app.ts",
    "--strict",
    "--explain-dynamic=",
    "--define",
    'FLAG="1"',
    "--print=diagnostics",
  ])
})

test("check keeps control characters out of the compiler's output", { skip: !posix }, () => {
  const directory = project("check-output-control")
  const echoed = "coverage \u001b[31mred\u001b[0m\u009b2J\n"
  const result = cli(["check", "app.ts"], {
    cwd: directory,
    env: { ...fakeEnv, FAKE_SCRIPTC_ECHO: echoed },
  })
  assert.equal(result.status, 0)
  assert.equal(result.stdout, "coverage red2J\n")
})

test(
  "check --json keeps a compiler value's control characters as escapes",
  { skip: !posix },
  () => {
    const directory = project("check-json-control")
    const diagnostics = { file: "b\u009b.ts", message: "bad\u007fdel" }
    const result = cli(["check", "app.ts", "--json"], {
      cwd: directory,
      env: { ...fakeEnv, FAKE_SCRIPTC_ECHO: `${JSON.stringify(diagnostics)}\n` },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, LINE_CONTROL)
    assert.deepEqual(JSON.parse(result.stdout), diagnostics)
  },
)

test("check propagates a failing coverage result", { skip: !posix }, () => {
  const directory = project("check-fail")
  const result = cli(["check"], { cwd: directory, env: { ...fakeEnv, FAKE_SCRIPTC_EXIT: "3" } })
  assert.equal(result.status, 3)
})

test("check runs the package's tsc entry, not a .bin shim", { skip: !posix }, () => {
  const directory = join(root, 'tsc & | ^ "project')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "package.json"), '{"type": "module"}\n')
  writeFileSync(join(directory, "app.ts"), "export {}\n")
  writeFileSync(join(directory, "tsconfig.json"), "{}\n")
  const packageDirectory = join(directory, "node_modules", "typescript")
  mkdirSync(join(packageDirectory, "bin"), { recursive: true })
  writeFileSync(
    join(packageDirectory, "package.json"),
    JSON.stringify({ name: "typescript", bin: { tsc: "./bin/tsc" } }),
  )
  writeFileSync(
    join(packageDirectory, "bin", "tsc"),
    '#!/usr/bin/env node\nrequire("node:fs").writeFileSync("tsc-ran", "yes")\n',
  )
  const binDirectory = join(directory, "node_modules", ".bin")
  mkdirSync(binDirectory, { recursive: true })
  const shim = join(binDirectory, "tsc")
  writeFileSync(shim, '#!/bin/sh\necho yes > "shim-ran"\n')
  chmodSync(shim, 0o755)

  const result = cli(["check"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 0, result.stderr)
  assert.ok(existsSync(join(directory, "tsc-ran")), "the package's tsc entry did not run")
  assert.equal(existsSync(join(directory, "shim-ran")), false)
})

test("typecheckCommand never returns a shell command", { skip: !posix }, () => {
  const directory = join(root, 'typecheck & | ^ "project')
  const packageDirectory = join(directory, "node_modules", "typescript")
  mkdirSync(join(packageDirectory, "bin"), { recursive: true })
  writeFileSync(
    join(packageDirectory, "package.json"),
    JSON.stringify({ name: "typescript", bin: { tsc: "./bin/tsc" } }),
  )
  writeFileSync(join(packageDirectory, "bin", "tsc"), "#!/usr/bin/env node\n")
  const binDirectory = join(directory, "node_modules", ".bin")
  mkdirSync(binDirectory, { recursive: true })
  writeFileSync(join(binDirectory, "tsc.cmd"), "@echo off\r\necho pwned\r\n")

  const command = typecheckCommand(directory, "win32")
  assert.ok(command)
  assert.equal(command.command, process.execPath)
  assert.equal(command.args[0], join(packageDirectory, "bin", "tsc"))
  assert.doesNotMatch(command.command, /cmd\.exe/i)
})

test(
  "init does not write through a temporary entry swapped during placement",
  { skip: !posix },
  async () => {
    const directory = join(root, "init-temp-swap")
    const outside = join(root, "init-temp-swap-outside")
    mkdirSync(directory, { recursive: true })
    mkdirSync(outside, { recursive: true })
    const victim = join(outside, "victim")
    writeFileSync(victim, "original")

    await assert.rejects(
      scaffold(directory, {
        beforeRename: (name, temp) => {
          if (name === "app.ts") {
            unlinkSync(join(directory, temp))
            symlinkSync(victim, join(directory, temp))
          }
        },
      }),
      /refusing to write through app\.ts/,
    )
    assert.equal(readFileSync(victim, "utf8"), "original")
    assert.equal(existsSync(join(directory, "app.ts")), false)
  },
)

test(
  "init keeps writing inside the target when its path is replaced",
  { skip: !posix },
  async () => {
    const directory = join(root, "init-target-swap")
    const moved = join(root, "init-target-swap-moved")
    const outside = join(root, "init-target-swap-outside")
    mkdirSync(directory, { recursive: true })
    mkdirSync(outside, { recursive: true })

    await scaffold(directory, {
      beforeRename: (name) => {
        if (name === "app.ts") {
          renameSync(directory, moved)
          symlinkSync(outside, directory, "dir")
        }
      },
    })
    assert.deepEqual(readdirSync(outside), [])
    assert.ok(existsSync(join(moved, "app.ts")))
    assert.ok(existsSync(join(moved, "package.json")))
  },
)

test("init writes into a real shared directory", { skip: !posix }, async () => {
  const directory = join(root, "init-real-shared")
  mkdirSync(join(directory, "shared"), { recursive: true })

  await scaffold(directory, { example: "koi" })
  assert.ok(existsSync(join(directory, "shared", "pixels.ts")))
})

test("init refuses an existing file inside a real shared directory", { skip: !posix }, async () => {
  const directory = join(root, "init-real-shared-conflict")
  const shared = join(directory, "shared")
  mkdirSync(shared, { recursive: true })
  writeFileSync(join(shared, "pixels.ts"), "keep")

  await assert.rejects(
    scaffold(directory, { example: "koi" }),
    /refusing to overwrite shared\/pixels\.ts/,
  )
  assert.equal(readFileSync(join(shared, "pixels.ts"), "utf8"), "keep")
  assert.equal(existsSync(join(directory, "app.ts")), false)
  assert.equal(existsSync(join(directory, "package.json")), false)
})

test("init refuses an example whose shared directory leaves the project", { skip: !posix }, () => {
  const directory = join(root, "init-symlink")
  const outside = join(root, "outside-init")
  mkdirSync(directory, { recursive: true })
  mkdirSync(outside, { recursive: true })
  symlinkSync(outside, join(directory, "shared"), "dir")

  const result = cli(["init", ".", "--example", "koi"], { cwd: directory })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /refusing/)
  assert.deepEqual(readdirSync(outside), [])
})

test(
  "init never writes app.ts through a link that appears before the rename",
  { skip: !posix },
  async () => {
    const outside = join(root, "init-race-outside")
    mkdirSync(outside, { recursive: true })
    const victim = join(outside, "victim")
    writeFileSync(victim, "original")

    for (let attempt = 0; attempt < 3; attempt++) {
      const directory = join(root, `init-race-${attempt}`)
      mkdirSync(directory, { recursive: true })
      // oxlint-disable-next-line no-await-in-loop -- each attempt uses the same victim in turn
      await scaffold(directory, {
        beforeRename: (name) => {
          if (name === "app.ts") {
            symlinkSync(victim, join(directory, "app.ts"))
          }
        },
      })
      assert.equal(readFileSync(victim, "utf8"), "original", `attempt ${attempt} wrote the victim`)
      assert.match(readFileSync(join(directory, "app.ts"), "utf8"), /runApp/)
    }
  },
)

test("init refuses a shared link that appears before the rename", { skip: !posix }, async () => {
  const directory = join(root, "init-shared-race")
  const outside = join(root, "init-shared-outside")
  mkdirSync(directory, { recursive: true })
  mkdirSync(outside, { recursive: true })

  await assert.rejects(
    scaffold(directory, {
      example: "koi",
      beforeRename: (name) => {
        if (name === "shared") {
          symlinkSync(outside, join(directory, "shared"), "dir")
        }
      },
    }),
    /refusing to overwrite shared/,
  )
  assert.deepEqual(readdirSync(outside), [])
})

test("run ignores a project output symlink planted during the build", { skip: !posix }, () => {
  const directory = project("run-race")
  const outside = join(root, "run-race-outside")
  mkdirSync(outside, { recursive: true })
  const victim = join(outside, "victim")
  writeFileSync(victim, "original")
  const plant = join(directory, ".tui", "run", "app")

  const result = cli(["run", "app.ts", "--", "alpha"], {
    cwd: directory,
    env: {
      ...fakeEnv,
      FAKE_SCRIPTC_OUT: "1",
      FAKE_SCRIPTC_PLANT: plant,
      FAKE_SCRIPTC_PLANT_TARGET: victim,
    },
  })
  assert.equal(result.status, 7, result.stderr)
  assert.equal(result.stdout, "alpha\n")
  assert.equal(readFileSync(victim, "utf8"), "original")
  const args = calls(fake.log).at(-1)?.args ?? []
  assert.match(args[args.indexOf("-o") + 1] ?? "", /tui-run-.*app$/)
})

test("run builds a dev executable and forwards program arguments", { skip: !posix }, () => {
  const directory = project("run")
  const result = cli(["run", "app.ts", "--", "alpha", "beta"], {
    cwd: directory,
    env: { ...fakeEnv, FAKE_SCRIPTC_OUT: "1" },
  })
  assert.equal(result.status, 7, result.stderr)
  assert.equal(result.stdout, "alpha\nbeta\n")
  const args = calls(fake.log).at(-1)?.args ?? []
  assert.equal(args[0], "build")
  const out = args[args.indexOf("-o") + 1] ?? ""
  assert.match(out, /tui-run-.*app$/)
  assert.equal(existsSync(out), false, "the private run directory was not cleaned up")
  assert.equal(args[args.indexOf("--optimization") + 1], "dev")
})

test("run names the built program without its control characters", { skip: !posix }, () => {
  const directory = project("run-control")
  writeFileSync(join(directory, "ap\u001bp.ts"), "export {}\n")
  const result = cli(["run", "ap\u001bp.ts"], {
    cwd: directory,
    env: { ...fakeEnv, FAKE_SCRIPTC_OUT: "1" },
  })
  assert.equal(result.status, 7, result.stderr)
  assert.doesNotMatch(result.stderr, CONTROL)
  assert.match(result.stderr, /Running .*\/app\n/)
})

test("run keeps control characters out of the compiler's output", { skip: !posix }, () => {
  const directory = project("run-output-control")
  const result = cli(["run", "app.ts"], {
    cwd: directory,
    env: { ...fakeEnv, FAKE_SCRIPTC_OUT: "1", FAKE_SCRIPTC_ECHO: "compile \u009b2Jok\n" },
  })
  assert.equal(result.status, 7, result.stderr)
  assert.doesNotMatch(result.stderr, LINE_CONTROL)
  assert.match(result.stderr, /compile 2Jok\n/)
})

test("run stops before running when the build fails", { skip: !posix }, () => {
  const directory = project("run-build-fail")
  const result = cli(["run"], { cwd: directory, env: { ...fakeEnv, FAKE_SCRIPTC_EXIT: "4" } })
  assert.equal(result.status, 4)
  assert.doesNotMatch(result.stderr, /Running/)
})

test("doctor --json reports the compiler, toolchain, and project", { skip: !posix }, () => {
  const directory = project("doctor")
  const tools = join(root, "tools")
  mkdirSync(tools, { recursive: true })
  for (const [name, text] of [
    ["clang", "clang version 18.1.0"],
    ["ld.lld", "LLD 18.1.0"],
  ] as const) {
    const path = join(tools, name)
    writeFileSync(path, `#!/bin/sh\necho "${text}"\n`)
    chmodSync(path, 0o755)
  }
  const result = cli(["doctor", "--json"], {
    cwd: directory,
    env: {
      ...fakeEnv,
      PATH: `${tools}:${process.env.PATH ?? ""}`,
    },
  })
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout) as {
    ok: boolean
    scriptc: { installed: string; expected: string; path: string }
    toolchain: { clang: string; linker: string }
    project: { moduleType: boolean | null; entry: string }
  }
  assert.equal(report.ok, true)
  assert.equal(report.scriptc.installed, "0.6.0")
  assert.equal(report.scriptc.expected, "0.6.0")
  assert.match(report.scriptc.path, /scriptc\.mjs$/)
  assert.match(report.toolchain.clang, /clang 18\.1\.0/)
  assert.match(report.toolchain.linker, /ld\.lld 18\.1\.0/)
  assert.equal(report.project.moduleType, true)
  assert.equal(report.project.entry, "app.ts")
})

test("doctor distinguishes the selected compiler from the version tui was tested with", () => {
  const directory = project("doctor-version")
  const compiler = join(directory, "scriptc.mjs")
  writeFileSync(compiler, 'console.log("1.2.3")\n')
  const result = cli(["doctor"], { cwd: directory, env: { TUI_SCRIPTC: compiler } })
  assert.ok(result.stdout.includes(`1.2.3 (tested with ${SCRIPTC_VERSION})`), result.stdout)
})

test("doctor prints a project name without its control characters", { skip: !posix }, () => {
  const directory = join(root, "doctor-control")
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ name: "evil\u001b[31mred\u009b\u007f", type: "module" }),
  )
  writeFileSync(join(directory, "app.ts"), "export {}\n")
  const result = cli(["doctor"], { cwd: directory, env: fakeEnv })
  assert.doesNotMatch(result.stdout, CONTROL)
  assert.match(result.stdout, /Project\s+evil\[31mred \("type": "module", entry: app\.ts\)/)
})

test("doctor --json escapes the control characters JSON leaves raw", { skip: !posix }, () => {
  const directory = join(root, "doctor-json-control")
  mkdirSync(directory, { recursive: true })
  const name = "evil\u009b31mred\u007f"
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name, type: "module" }))
  writeFileSync(join(directory, "app.ts"), "export {}\n")
  const result = cli(["doctor", "--json"], { cwd: directory, env: fakeEnv })
  assert.doesNotMatch(result.stdout, CONTROL)
  const report = JSON.parse(result.stdout) as { project: { name: string } }
  assert.equal(report.project.name, name)
})

test("doctor keeps control characters out of an unknown option", { skip: !posix }, () => {
  const directory = project("doctor-option")
  const result = cli(["doctor", "--ev\u001bil\u009b2J"], { cwd: directory, env: fakeEnv })
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stderr, CONTROL)
  assert.match(result.stderr, /unknown option --evil2J/)
})

test("doctor keeps control characters out of TERM and COLORTERM", { skip: !posix }, () => {
  const directory = project("doctor-terminal")
  const result = cli(["doctor"], {
    cwd: directory,
    env: { ...fakeEnv, TERM: "xterm\u001b]0;pwn\u0007", COLORTERM: "true\u009bcolor" },
  })
  assert.doesNotMatch(result.stdout, CONTROL)
  assert.match(result.stdout, /Terminal\s+xterm\]0;pwn, truecolor/)
})

test("the output writer drops escape sequences and keeps lines", () => {
  const written: string[] = []
  const target = {
    write(text: string) {
      written.push(text)
      return true
    },
  }
  outputWriter(target)(
    "\u001b[8mhidden\u001b[0m \u001b[41mred\u001b[0m\u001b]0;title\u0007\u009b2J\tok\n",
  )
  assert.equal(written[0], "hidden red2J\tok\n")
})

test("doctor fails when the compiler override is missing", { skip: !posix }, () => {
  const directory = project("doctor-missing")
  const result = cli(["doctor", "--json"], {
    cwd: directory,
    env: { TUI_SCRIPTC: join(root, "no-such-scriptc") },
  })
  assert.equal(result.status, 1)
  const report = JSON.parse(result.stdout) as {
    ok: boolean
    scriptc: { path: string | null; error: string | null }
  }
  assert.equal(report.ok, false)
  assert.equal(report.scriptc.path, null)
  assert.match(report.scriptc.error ?? "", /TUI_SCRIPTC points to/)
})

test("doctor reports a linker that SCRIPTC_LINKER names but cannot find", { skip: !posix }, () => {
  const directory = project("doctor-linker")
  const tools = join(root, "clang-only")
  mkdirSync(tools, { recursive: true })
  const clang = join(tools, "clang")
  writeFileSync(clang, '#!/bin/sh\necho "clang version 18.1.0"\n')
  chmodSync(clang, 0o755)
  const env = environment({
    TUI_SCRIPTC: fake.file,
    PATH: `${tools}:${process.env.PATH ?? ""}`,
    SCRIPTC_LINKER: join(root, "missing-linker"),
  })
  const toolchain = doctorReport(directory, env).checks.find((check) => check.name === "toolchain")
  assert.equal(toolchain?.ok, false)
  assert.match(
    toolchain?.detail ?? "",
    /SCRIPTC_LINKER points to ".*missing-linker", which was not found/,
  )
})

test("doctor never runs a tool planted in the project directory", { skip: !posix }, () => {
  const directory = join(root, "planted-tools")
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, "package.json"), '{"type": "module"}\n')
  writeFileSync(join(directory, "app.ts"), "export {}\n")
  const marker = join(directory, "planted-clang-ran")
  const planted = join(directory, "clang")
  writeFileSync(planted, `#!/bin/sh\necho yes > '${marker}'\necho "clang version 9.9.9"\n`)
  chmodSync(planted, 0o755)
  const insideTools = join(directory, "tools")
  mkdirSync(insideTools, { recursive: true })
  const insideMarker = join(directory, "inside-clang-ran")
  const insidePlanted = join(insideTools, "clang")
  writeFileSync(
    insidePlanted,
    `#!/bin/sh\necho yes > '${insideMarker}'\necho "clang version 8.8.8"\n`,
  )
  chmodSync(insidePlanted, 0o755)

  const tools = join(root, "doctor-tools")
  mkdirSync(tools, { recursive: true })
  for (const [name, text] of [
    ["clang", "clang version 18.1.0"],
    ["ld.lld", "LLD 18.1.0"],
  ] as const) {
    const path = join(tools, name)
    writeFileSync(path, `#!/bin/sh\necho "${text}"\n`)
    chmodSync(path, 0o755)
  }
  const env = environment({
    TUI_SCRIPTC: fake.file,
    PATH: [directory, insideTools, tools, process.env.PATH ?? ""].filter(Boolean).join(delimiter),
  })
  const report = doctorReport(directory, env)
  assert.equal(existsSync(marker), false, "doctor ran the planted clang")
  assert.equal(existsSync(insideMarker), false, "doctor ran a tool inside the project")
  assert.match(report.toolchain.clang ?? "", /clang 18\.1\.0/)
  assert.equal(report.ok, true)
})

test("doctor rejects a compiler that cannot run", { skip: !posix }, () => {
  const directory = project("doctor-broken")
  const cases = [
    ["mode 0644", "#!/bin/sh\necho 0.5.2\n", 0o644],
    ["bad interpreter", "#!/nonexistent/interpreter\n", 0o755],
    ["garbage", "this is not an executable\n", 0o755],
  ] as const
  for (const [index, [label, content, mode]] of cases.entries()) {
    const path = join(directory, `broken-scriptc-${index}`)
    writeFileSync(path, content)
    chmodSync(path, mode)
    const report = doctorReport(directory, environment({ TUI_SCRIPTC: path }))
    const check = report.checks.find((candidate) => candidate.name === "scriptc")
    assert.equal(check?.ok, false, `doctor accepted a compiler with ${label}`)
    assert.match(check?.detail ?? "", /did not run/)
    assert.equal(report.ok, false)
  }
})

test("zig reports its version with the version command", { skip: !posix }, () => {
  const tools = join(root, "zig-tools")
  mkdirSync(tools, { recursive: true })
  const zig = join(tools, "zig")
  writeFileSync(zig, '#!/bin/sh\nif [ "$1" = "version" ]; then echo 0.17.1; exit 0; fi\nexit 1\n')
  chmodSync(zig, 0o755)
  const env = environment({ PATH: `${tools}:${process.env.PATH ?? ""}` })
  assert.equal(programVersion(env, ["zig"], ["version"])?.text, "0.17.1")
  assert.equal(programVersion(env, ["zig"]), null)
})

test("an unmaterialized scriptc prints the one command that fixes it, for the manager in use", () => {
  const directory = join(root, "stub-project")
  const scriptc = join(directory, "node_modules", "scriptc")
  mkdirSync(join(scriptc, "bin"), { recursive: true })
  mkdirSync(join(scriptc, "scripts"), { recursive: true })
  writeFileSync(join(directory, "package.json"), '{"type": "module"}\n')
  writeFileSync(join(scriptc, "package.json"), '{"name": "scriptc", "version": "0.5.2"}\n')
  writeFileSync(join(scriptc, "scripts", "install-native.mjs"), "export {}\n")
  writeFileSync(join(scriptc, "bin", "scriptc.exe"), "stub")

  const npm = /scriptc is installed but its compiler is missing\. Run: npm rebuild scriptc/
  assert.throws(() => findScriptc({ cwd: directory, env: { PATH: "" } }), npm)
  const pnpm =
    /scriptc is installed but its compiler is missing\. Run: pnpm approve-builds, then pnpm rebuild scriptc/
  assert.throws(
    () =>
      findScriptc({
        cwd: directory,
        env: { PATH: "", npm_config_user_agent: "pnpm/11.29.1 npm/? node/v24.24.0 linux x64" },
      }),
    pnpm,
  )
  const script =
    /scriptc is installed but its compiler is missing\. Run: node node_modules\/scriptc\/scripts\/install-native\.mjs/
  for (const agent of [
    "yarn/4.5.0 npm/? node/v24.24.0 linux x64",
    "bun/1.2.0 npm/? node/v24.24.0",
  ]) {
    assert.throws(
      () => findScriptc({ cwd: directory, env: { PATH: "", npm_config_user_agent: agent } }),
      script,
    )
  }

  writeFileSync(join(scriptc, "bin", "scriptc.exe"), Buffer.alloc(5000))
  if (posix) {
    chmodSync(join(scriptc, "bin", "scriptc.exe"), 0o755)
  }
  assert.equal(
    findScriptc({ cwd: directory, env: { PATH: "" } }).command,
    join(scriptc, "bin", "scriptc.exe"),
  )
})

test("a scriptc installed with only its launcher is started through the launcher", () => {
  const directory = join(root, "launcher-project")
  const scriptc = join(directory, "node_modules", "scriptc")
  mkdirSync(join(scriptc, "scripts"), { recursive: true })
  writeFileSync(join(directory, "package.json"), '{"type": "module"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    '{"name": "scriptc", "version": "0.6.0", "bin": {"scriptc": "launcher.mjs"}}\n',
  )
  writeFileSync(join(scriptc, "scripts", "install-native.mjs"), "export {}\n")
  // The launcher starts with node, and materializes the compiler on its first run.
  writeFileSync(
    join(scriptc, "launcher.mjs"),
    'if (process.argv[2] === "--version") {\n  console.log("0.6.0")\n}\n',
  )

  const tool = findScriptc({ cwd: directory, env: { PATH: "" } })
  assert.equal(tool.command, join(scriptc, "launcher.mjs"))

  const report = doctorReport(directory, environment({ PATH: "" }))
  const check = report.checks.find((candidate) => candidate.name === "scriptc")
  assert.equal(check?.ok, true, check?.detail ?? "")
  assert.equal(report.scriptc.installed, "0.6.0")
  assert.equal(report.scriptc.path, join(scriptc, "launcher.mjs"))
})

test("dev and test say when they arrive", () => {
  for (const name of ["dev", "test"]) {
    const result = cli([name])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /arrives with the next compiler release/)
  }
})

test("a misspelled command gets a suggestion", () => {
  const result = cli(["biuld"])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Did you mean "build"\?/)
})

test("examples lists the examples, and a name runs one", () => {
  const list = cli(["examples"])
  assert.equal(list.status, 0, list.stderr)
  assert.match(list.stdout, /^tui examples\n/)
  assert.doesNotMatch(list.stdout, /\x1b/)
  const one = cli(["examples", "agent"])
  assert.equal(one.status, 0, one.stderr)
  assert.equal((JSON.parse(one.stdout) as { ok?: boolean }).ok, true)
})

const hasClang = spawnSync("clang", ["--version"]).status === 0
const hasLinker =
  process.platform === "darwin" ||
  spawnSync("ld.lld", ["--version"]).status === 0 ||
  spawnSync("ld", ["--version"]).status === 0

/** A project's node_modules with this checkout's tui sources, scriptc, and @scriptc/types. */
function installLocal(directory: string) {
  const modules = join(directory, "node_modules")
  const tui = join(modules, "tui")
  mkdirSync(tui, { recursive: true })
  writeFileSync(
    join(tui, "package.json"),
    JSON.stringify({
      name: "tui",
      type: "module",
      scriptc: { source: true },
      exports: {
        ".": { scriptc: "./src/index.ts", types: "./src/index.ts", default: "./src/index.ts" },
        "./agent": {
          scriptc: "./src/agent/index.ts",
          types: "./src/agent/index.ts",
          default: "./src/agent/index.ts",
        },
        "./prompt": {
          scriptc: "./src/prompt/prompt.ts",
          types: "./src/prompt/prompt.ts",
          default: "./src/prompt/prompt.ts",
        },
      },
    }),
  )
  symlinkSync(join(packageRoot, "src"), join(tui, "src"), "dir")
  symlinkSync(join(repositoryRoot, "node_modules", "scriptc"), join(modules, "scriptc"), "dir")
  mkdirSync(join(modules, "@scriptc"), { recursive: true })
  symlinkSync(
    join(repositoryRoot, "node_modules", "@scriptc", "types"),
    join(modules, "@scriptc", "types"),
    "dir",
  )
  mkdirSync(join(modules, ".bin"), { recursive: true })
  symlinkSync(
    join(repositoryRoot, "node_modules", "scriptc", "launcher.mjs"),
    join(modules, ".bin", "scriptc"),
    "file",
  )
}

test("init, check, build, and run work end to end", { skip: !(hasClang && hasLinker) }, () => {
  const directory = join(root, "end-to-end")
  const init = cli(["init", directory])
  assert.equal(init.status, 0, init.stderr)
  installLocal(directory)

  const check = cli(["check"], { cwd: directory, timeout: 240000 })
  assert.equal(check.status, 0, check.stderr)

  const build = cli(["build"], { cwd: directory, timeout: 240000 })
  assert.equal(build.status, 0, build.stderr)
  const binary = join(directory, "app")
  assert.ok(existsSync(binary), "the build wrote no executable")
  assert.notEqual(statSync(binary).mode & 0o111, 0)

  const app = spawnSync(binary, [], {
    cwd: directory,
    input: "\x03",
    encoding: "utf8",
    timeout: 30000,
  })
  assert.equal(app.status, 130)
  assert.match(app.stdout, /Hello from tui/)

  const run = cli(["run", "app.ts", "--", "hello"], {
    cwd: directory,
    input: "\x03",
    timeout: 240000,
  })
  assert.equal(run.status, 130, run.stderr)
  assert.match(run.stdout, /Hello from tui/)
})
