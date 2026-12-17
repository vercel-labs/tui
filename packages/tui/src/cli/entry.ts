import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { CommandError, shownPath } from "./scriptc.ts"

// Where `tui init` writes, then the names a project usually gives its entry.
const CANDIDATES = ["app.ts", "src/app.ts", "src/index.ts", "index.ts", "main.ts", "src/main.ts"]

/** The entry file a command builds, runs, or checks. @internal */
function findEntry(cwd: string, explicit?: string) {
  if (explicit) {
    const path = resolve(cwd, explicit)
    if (!existsSync(path)) {
      throw new CommandError(`could not find ${explicit}`)
    }
    return path
  }
  for (const candidate of CANDIDATES) {
    const path = join(cwd, candidate)
    if (existsSync(path)) {
      return path
    }
  }
  throw new CommandError(
    `could not find an entry file (checked ${CANDIDATES.join(", ")}). Pass a file, for example: tui build app.ts`,
  )
}

/** The entry as scriptc should print it: relative to the project when it is inside it. @internal */
function entryArgument(cwd: string, entry: string) {
  return shownPath(cwd, entry)
}

/** Whether a module type a package.json declares makes Node read a `.ts` entry as ESM. */
function esmEntry(entry: string) {
  return /\.(?:m[jt]s)$/i.test(entry)
}

/**
 * Why a project cannot build its entry, or null when it can. A package.json that declares
 * CommonJS makes Node and scriptc read a `.ts` file as CommonJS, where the app's `import`
 * statements do not parse. A project without a `type` field needs no change: Node detects the
 * module syntax, and scriptc reads the file as a module.
 * @internal
 */
function moduleTypeHint(cwd: string, entry: string) {
  if (esmEntry(entry)) {
    return null
  }
  const manifest = join(cwd, "package.json")
  if (!existsSync(manifest)) {
    return null
  }
  let type: unknown
  try {
    type = (JSON.parse(readFileSync(manifest, "utf8")) as { type?: unknown }).type
  } catch {
    return null
  }
  if (type !== "commonjs") {
    return null
  }
  const shown = shownPath(cwd, entry)
  return `package.json sets "type": "commonjs", so Node and scriptc read ${shown} as CommonJS. Set "type": "module" or remove that field.`
}

export { CANDIDATES, entryArgument, findEntry, moduleTypeHint }
