import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { encodeDefine } from "./build.ts"
import { entryArgument, findEntry, requireModuleType } from "./entry.ts"
import { CommandError, findScriptc, runScriptc } from "./scriptc.ts"

const CHECK_HELP = `Typecheck the app and check that it compiles to native code.

Usage:
  npx tui check [entry] [options]

The entry defaults to app.ts, then src/app.ts, src/index.ts, index.ts, main.ts.

Options:
  --strict                    Fail on the findings that measure performance and static rules.
  --json                      Print scriptc diagnostics as JSON.
  --explain-dynamic[=<name>]  Explain the dynamic values that keep code from compiling.
  --define <key=value>        Set a define. The value is read as a JSON string. Repeatable.
  --no-tsc                    Skip tsc when the project has a tsconfig.json and a local tsc.
  -h, --help                  Show this message.

A project with a tsconfig.json and a local tsc also runs "tsc --noEmit", which typechecks
files the app does not import, such as its tests.
`

/** The `tsc` a project installed, or null. @internal */
function localTypechecker(cwd: string) {
  const names = process.platform === "win32" ? ["tsc.cmd", "tsc-ts.cmd"] : ["tsc", "tsc-ts"]
  for (const name of names) {
    const path = join(cwd, "node_modules", ".bin", name)
    if (existsSync(path)) {
      return path
    }
  }
  return null
}

/** Runs a project's `tsc --noEmit`. @internal */
async function runTsc(path: string, cwd: string) {
  const child = spawn(path, ["--noEmit"], {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  })
  return await new Promise<number>((resolvePromise, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(new CommandError(`cannot run tsc: ${error.message}`))
    })
    child.on("exit", (code, signal) => resolvePromise(code ?? (signal ? 1 : 0)))
  })
}

/** Runs `tui check`. @internal */
async function checkCommand(args: readonly string[]) {
  const cwd = process.cwd()
  const positional: string[] = []
  const defines: string[] = []
  let strict = false
  let json = false
  let noTsc = false
  let explain: string | undefined
  let help = false

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === "-h" || arg === "--help") {
      help = true
    } else if (arg === "--strict") {
      strict = true
    } else if (arg === "--json") {
      json = true
    } else if (arg === "--no-tsc") {
      noTsc = true
    } else if (arg === "--explain-dynamic") {
      explain = ""
    } else if (arg.startsWith("--explain-dynamic=")) {
      explain = arg.slice("--explain-dynamic=".length)
    } else if (arg === "--define") {
      const value = args[++index]
      if (value === undefined) {
        throw new CommandError("--define takes a value")
      }
      defines.push(encodeDefine(value))
    } else if (arg.startsWith("--define=")) {
      defines.push(encodeDefine(arg.slice("--define=".length)))
    } else if (arg.startsWith("-")) {
      throw new CommandError(`unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  if (positional.length > 1) {
    throw new CommandError("takes one entry file")
  }
  if (help) {
    process.stdout.write(CHECK_HELP)
    return 0
  }
  requireModuleType(cwd)
  const entry = findEntry(cwd, positional[0])
  const tool = findScriptc({ cwd })
  const coverage = ["coverage", entryArgument(cwd, entry)]
  if (strict) {
    coverage.push("--strict")
  } else {
    coverage.push("--fail-on", "blockers")
  }
  if (explain !== undefined) {
    coverage.push(`--explain-dynamic=${explain}`)
  }
  for (const define of defines) {
    coverage.push("--define", define)
  }
  if (json) {
    coverage.push("--print=diagnostics")
  }
  const code = await runScriptc(tool, coverage, { cwd })
  if (code !== 0 || json || noTsc) {
    return code
  }
  if (!existsSync(join(cwd, "tsconfig.json"))) {
    return code
  }
  const tsc = localTypechecker(cwd)
  if (!tsc) {
    return code
  }
  process.stderr.write(`Typechecking with ${tsc.includes("tsc-ts") ? "tsc-ts" : "tsc"}\n`)
  return await runTsc(tsc, cwd)
}

export { CHECK_HELP, checkCommand, localTypechecker, runTsc }
