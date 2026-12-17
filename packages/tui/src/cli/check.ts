import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { encodeDefine } from "./build.ts"
import { entryArgument, findEntry, moduleTypeHint } from "./entry.ts"
import { CommandError, findScriptc, runScriptc } from "./scriptc.ts"
import { outputWriter } from "./text.ts"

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

/** The JavaScript entry a package's `bin` names, or null. @internal */
function packageBin(directory: string, name: string) {
  const manifestPath = join(directory, "package.json")
  if (!existsSync(manifestPath)) {
    return null
  }
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      bin?: string | Record<string, string>
    }
    const bins = typeof manifest.bin === "string" ? { [name]: manifest.bin } : (manifest.bin ?? {})
    const entry =
      bins[name] ??
      Object.values(bins).find((value) => /(?:^|[\\/])tsc(?:-ts)?(?:\.js)?$/.test(value)) ??
      Object.values(bins)[0]
    if (!entry) {
      return null
    }
    const path = resolve(directory, entry)
    return existsSync(path) ? path : null
  } catch {
    return null
  }
}

/**
 * The project's typechecker as a Node.js program. On Windows a `.cmd` shim is never started
 * through a shell; the package's own JavaScript entry is run instead.
 * @internal
 */
function typecheckCommand(cwd: string, platform: NodeJS.Platform = process.platform) {
  for (const name of ["typescript", "tsc-ts"]) {
    const path = packageBin(join(cwd, "node_modules", name), name)
    if (path) {
      return {
        command: process.execPath,
        args: [path],
        label: name === "tsc-ts" ? "tsc-ts" : "tsc",
      }
    }
  }
  if (platform !== "win32") {
    for (const name of ["tsc", "tsc-ts"]) {
      const path = join(cwd, "node_modules", ".bin", name)
      if (existsSync(path)) {
        return { command: path, args: [], label: name }
      }
    }
  }
  return null
}

/** Runs a project's `tsc --noEmit`, with no shell, keeping control characters out of its output. @internal */
async function runTsc(command: string, args: readonly string[], cwd: string) {
  const child = spawn(command, [...args, "--noEmit"], {
    cwd,
    stdio: ["inherit", "pipe", "pipe"],
    shell: false,
  })
  child.stdout?.setEncoding("utf8")
  child.stderr?.setEncoding("utf8")
  child.stdout?.on("data", outputWriter(process.stdout))
  child.stderr?.on("data", outputWriter(process.stderr))
  return await new Promise<number>((resolvePromise, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(new CommandError(`cannot run tsc: ${error.message}`))
    })
    child.on("close", (code, signal) => resolvePromise(code ?? (signal ? 1 : 0)))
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
  const entry = findEntry(cwd, positional[0])
  const blocked = moduleTypeHint(cwd, entry)
  if (blocked) {
    throw new CommandError(blocked)
  }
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
  const code = await runScriptc(tool, coverage, { cwd, json })
  if (code !== 0 || json || noTsc) {
    return code
  }
  if (!existsSync(join(cwd, "tsconfig.json"))) {
    return code
  }
  const tsc = typecheckCommand(cwd)
  if (!tsc) {
    return code
  }
  process.stderr.write(`Typechecking with ${tsc.label}\n`)
  return await runTsc(tsc.command, tsc.args, cwd)
}

export { CHECK_HELP, checkCommand, packageBin, runTsc, typecheckCommand }
