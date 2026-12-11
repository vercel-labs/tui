import { lstatSync, mkdirSync, realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { CommandError, isInside } from "./scriptc.ts"

/** The real path of a project directory, creating it when it does not exist. @internal */
function projectRoot(directory: string) {
  mkdirSync(directory, { recursive: true })
  return realpathSync(directory)
}

/**
 * Creates a directory under a real project root, following only symlinks that stay inside it.
 * A symlink that leaves the project is refused before anything is written through it.
 * @internal
 */
function directoryInside(root: string, segments: readonly string[]) {
  let current = root
  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue
    }
    const next = join(current, segment)
    let stat
    try {
      stat = lstatSync(next)
    } catch {
      mkdirSync(next)
      current = next
      continue
    }
    if (stat.isSymbolicLink()) {
      let real: string
      try {
        real = realpathSync(next)
      } catch {
        throw new CommandError(`refusing to write through "${next}": it points outside the project`)
      }
      if (!isInside(root, real)) {
        throw new CommandError(`refusing to write outside the project: ${next}`)
      }
      if (!statSync(real).isDirectory()) {
        throw new CommandError(`refusing to write through "${next}": it is not a directory`)
      }
      current = real
    } else if (stat.isDirectory()) {
      current = next
    } else {
      throw new CommandError(`refusing to replace "${next}" with a directory`)
    }
  }
  return current
}

/** The path of a file under a real project root, creating its parent directories safely. @internal */
function fileInside(root: string, relativePath: string) {
  const parts = relativePath.split(/[\\/]+/).filter(Boolean)
  const name = parts.pop()
  if (!name) {
    throw new CommandError(`invalid file path "${relativePath}"`)
  }
  return join(directoryInside(root, parts), name)
}

/** Refuses an output path that is already a symbolic link. @internal */
function refuseSymbolicLink(path: string) {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw new CommandError(`refusing to write through "${path}": it is a symbolic link`)
    }
  } catch (error) {
    if (error instanceof CommandError) {
      throw error
    }
  }
}

export { directoryInside, fileInside, projectRoot, refuseSymbolicLink }
