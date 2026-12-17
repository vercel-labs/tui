import { basename } from "node:path"
import { entryArgument, findEntry, moduleTypeHint } from "./entry.ts"
import { CommandError, findScriptc, runScriptc, scriptcEnv } from "./scriptc.ts"
import { printable } from "./text.ts"

const BUILD_HELP = `Compile a TypeScript entry to a native executable.

Usage:
  npx tui build [entry] [options]

The entry defaults to app.ts, then src/app.ts, src/index.ts, index.ts, main.ts.

Options:
  -o, --out <path>       Write the executable to this path. Default: ./<entry name>.
  --release              Optimize for release and strip symbols. The default.
  --dev                  Build without optimizing, for debugging.
  --speed                Optimize for speed. The executable is larger.
  --size                 Use the release build until scriptc adds a size mode.
  --no-strip             Keep symbols.
  --static               Link the C library into the executable. Linux only.
  --strict               Fail on the findings that measure performance and static rules.
  --target <triple>      Cross-compile for this target.
  --define <key=value>   Set a define. The value is read as a JSON string. Repeatable.
  --json                 Print scriptc diagnostics as JSON.
  -h, --help             Show this message.
`

/** @internal */
type Optimization = "release" | "dev" | "speed"

type BuildSettings = {
  entry: string
  out: string
  optimize: Optimization
  strip: boolean
  static: boolean
  strict: boolean
  target?: string
  defines: string[]
  json: boolean
}

/** The platform a target triple names, or the host when there is no target. @internal */
function targetPlatform(target?: string) {
  const value = target ?? process.env.SCRIPTC_TARGET
  if (!value) {
    return process.platform
  }
  if (/windows/i.test(value)) {
    return "win32"
  }
  if (/darwin|apple/i.test(value)) {
    return "darwin"
  }
  if (/linux/i.test(value)) {
    return "linux"
  }
  return value
}

/** The name of an entry without its extension. @internal */
function entryName(entry: string) {
  return basename(entry).replace(/\.(?:[cm]?[jt]sx?)$/i, "")
}

/** The default executable for an entry: `app.ts` writes `./app`. @internal */
function defaultOutput(entry: string) {
  return `./${entryName(entry)}`
}

/** Adds `.exe` to an explicit output for a Windows target. @internal */
function windowsOutput(path: string, platform: string) {
  if (platform !== "win32" || path.toLowerCase().endsWith(".exe")) {
    return path
  }
  return `${path}.exe`
}

/** A `--define` value as a JSON string, which is what scriptc reads. @internal */
function encodeDefine(input: string) {
  const equals = input.indexOf("=")
  if (equals < 1) {
    throw new CommandError(`--define takes <key=value>, not "${input}"`)
  }
  const key = input.slice(0, equals)
  const value = input.slice(equals + 1)
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      if (typeof JSON.parse(value) === "string") {
        return `${key}=${value}`
      }
    } catch {
      // Not JSON: quote it below like any other value.
    }
  }
  return `${key}=${JSON.stringify(value)}`
}

/** Adds the release or development NODE_ENV define unless the caller set it. @internal */
function withNodeEnv(defines: readonly string[], value: "production" | "development") {
  if (defines.some((define) => define.startsWith("process.env.NODE_ENV="))) {
    return [...defines]
  }
  return [`process.env.NODE_ENV=${JSON.stringify(value)}`, ...defines]
}

/** The arguments for `scriptc build`. @internal */
function buildArguments(settings: BuildSettings) {
  const args = [
    "build",
    settings.entry,
    "-o",
    settings.out,
    "--no-keep-llvm",
    "--optimization",
    settings.optimize,
  ]
  if (settings.strip) {
    args.push("--strip")
  }
  if (settings.static) {
    args.push("--static")
  }
  if (settings.strict) {
    args.push("--strict")
  }
  for (const define of settings.defines) {
    args.push("--define", define)
  }
  if (settings.json) {
    args.push("--print=diagnostics")
  }
  return args
}

/** Builds one project, returning scriptc's exit code. @internal */
async function executeBuild(settings: BuildSettings, cwd: string, status = true) {
  const platform = targetPlatform(settings.target)
  if (settings.static && platform !== "linux") {
    throw new CommandError(`--static is only supported for Linux targets (target: ${platform})`, 2)
  }
  const tool = findScriptc({ cwd })
  const env = scriptcEnv()
  if (settings.target) {
    env.SCRIPTC_TARGET = settings.target
  }
  if (status && !settings.json) {
    process.stderr.write(`Building ${printable(settings.entry)} to ${printable(settings.out)}\n`)
  }
  return await runScriptc(tool, buildArguments(settings), { cwd, env, json: settings.json })
}

/** Reads the build flags shared by `tui build` and `tui run`. @internal */
function parseBuildOptions(args: readonly string[], defaults: { optimize: Optimization }) {
  const positional: string[] = []
  const defines: string[] = []
  let out: string | undefined
  let optimize: Optimization | undefined
  let mode: string | undefined
  let strip = defaults.optimize !== "dev"
  let noStrip = false
  let staticLink = false
  let strict = false
  let target: string | undefined
  let json = false
  let help = false

  const choose = (next: string) => {
    if (mode) {
      throw new CommandError("choose one of --release, --dev, --speed, and --size")
    }
    mode = next
    if (next === "dev") {
      optimize = "dev"
      strip = false
    } else if (next === "speed") {
      optimize = "speed"
      strip = true
    } else {
      optimize = "release"
      strip = true
    }
  }
  const value = (index: number, name: string) => {
    const next = args[index]
    if (next === undefined) {
      throw new CommandError(`${name} takes a value`)
    }
    return next
  }

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === "-h" || arg === "--help") {
      help = true
    } else if (arg === "-o" || arg === "--out") {
      out = value(++index, arg)
    } else if (arg.startsWith("--out=")) {
      out = arg.slice("--out=".length)
    } else if (arg === "--release") {
      choose("release")
    } else if (arg === "--dev") {
      choose("dev")
    } else if (arg === "--speed") {
      choose("speed")
    } else if (arg === "--size") {
      choose("size")
    } else if (arg === "--no-strip") {
      noStrip = true
    } else if (arg === "--static") {
      staticLink = true
    } else if (arg === "--strict") {
      strict = true
    } else if (arg === "--target") {
      target = value(++index, arg)
    } else if (arg.startsWith("--target=")) {
      target = arg.slice("--target=".length)
    } else if (arg === "--define") {
      defines.push(encodeDefine(value(++index, arg)))
    } else if (arg.startsWith("--define=")) {
      defines.push(encodeDefine(arg.slice("--define=".length)))
    } else if (arg === "--json") {
      json = true
    } else if (arg.startsWith("-")) {
      throw new CommandError(`unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  if (positional.length > 1) {
    throw new CommandError("takes one entry file")
  }
  return {
    positional,
    out,
    optimize: optimize ?? defaults.optimize,
    strip: noStrip ? false : strip,
    staticLink,
    strict,
    target,
    defines,
    json,
    help,
  }
}

/** Runs `tui build`. @internal */
async function buildCommand(args: readonly string[]) {
  const cwd = process.cwd()
  const options = parseBuildOptions(args, { optimize: "release" })
  if (options.help) {
    process.stdout.write(BUILD_HELP)
    return 0
  }
  const entry = findEntry(cwd, options.positional[0])
  const blocked = moduleTypeHint(cwd, entry)
  if (blocked) {
    throw new CommandError(blocked)
  }
  const platform = targetPlatform(options.target)
  const settings: BuildSettings = {
    entry: entryArgument(cwd, entry),
    out: windowsOutput(options.out ?? defaultOutput(entry), platform),
    optimize: options.optimize,
    strip: options.strip,
    static: options.staticLink,
    strict: options.strict,
    target: options.target,
    defines: withNodeEnv(
      options.defines,
      options.optimize === "dev" ? "development" : "production",
    ),
    json: options.json,
  }
  return await executeBuild(settings, cwd)
}

export {
  BUILD_HELP,
  buildArguments,
  buildCommand,
  type BuildSettings,
  defaultOutput,
  encodeDefine,
  entryName,
  executeBuild,
  type Optimization,
  parseBuildOptions,
  targetPlatform,
  windowsOutput,
  withNodeEnv,
}
