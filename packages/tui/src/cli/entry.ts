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

/** Refuses a project whose TypeScript files Node would read as CommonJS. @internal */
function requireModuleType(cwd: string) {
  const path = join(cwd, "package.json")
  if (!existsSync(path)) {
    return
  }
  let manifest: { type?: string }
  try {
    manifest = JSON.parse(readFileSync(path, "utf8")) as { type?: string }
  } catch {
    return
  }
  if (manifest.type !== "module") {
    throw new CommandError(
      'package.json is missing "type": "module". Add it so TypeScript files load as ES modules.',
    )
  }
}

export { CANDIDATES, entryArgument, findEntry, requireModuleType }
