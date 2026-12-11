import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { randomBytes } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { exampleFile } from "./examples.ts"
import { examplesDirectory, packageVersion, toPackageImports } from "./files.ts"
import { SCRIPTC_VERSION } from "./scriptc.ts"

const APP = `import { runApp, text } from "tui"

runApp({
  view: (frame) => {
    text(frame, 0, 0, "Hello from tui")
    text(frame, 0, 2, "Press Ctrl+C to quit.", frame.theme.muted)
  },
})
`

/** @internal */
function packageJson(name: string) {
  const version = packageVersion()
  return `${JSON.stringify(
    {
      name,
      private: true,
      type: "module",
      scripts: {
        dev: "node app.ts",
        build: "tui build",
        check: "tui check",
        start: "tui run",
      },
      dependencies: {
        tui: version ? `^${version}` : "latest",
      },
      devDependencies: {
        scriptc: SCRIPTC_VERSION,
      },
    },
    null,
    2,
  )}\n`
}

const DIRECTORY_FLAGS =
  constants.O_RDONLY |
  ((constants as { O_DIRECTORY?: number }).O_DIRECTORY ?? 0) |
  ((constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0)

/** The identity of a directory: its device and inode. @internal */
type Identity = { dev: bigint; ino: bigint }

/** @internal */
function sameIdentity(a: Identity, b: Identity) {
  return a.dev === b.dev && a.ino === b.ino
}

/** The identity of the current directory. @internal */
function currentIdentity() {
  const stat = statSync(".", { bigint: true })
  return { dev: stat.dev, ino: stat.ino }
}

/**
 * Opens a directory that is not a link and returns its handle and identity. The path is checked
 * again after opening, so a swap during the open is caught before anything is written.
 * @internal
 */
function holdDirectory(path: string) {
  const before = lstatSync(path, { bigint: true })
  if (before.isSymbolicLink() || !before.isDirectory()) {
    throw new Error(`refusing to write through "${path}": it is not a directory`)
  }
  const fd = openSync(path, DIRECTORY_FLAGS)
  const held = fstatSync(fd, { bigint: true })
  const identity = { dev: held.dev, ino: held.ino }
  const after = lstatSync(path, { bigint: true })
  if (
    after.isSymbolicLink() ||
    !after.isDirectory() ||
    !sameIdentity({ dev: after.dev, ino: after.ino }, identity)
  ) {
    closeSync(fd)
    throw new Error(`refusing to write through "${path}": it changed while opening`)
  }
  return { fd, identity }
}

/** Whether a path exists, including a dangling symbolic link. @internal */
function pathExists(path: string) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** A group of files under one top-level name. @internal */
type Group = { directory: boolean; text: string; entries: Map<string, string> }

/** Groups scaffold files by their top-level entry. @internal */
function groupFiles(files: Map<string, string>) {
  const groups = new Map<string, Group>()
  for (const [path, text] of files) {
    const parts = path.split(/[\\/]+/).filter(Boolean)
    const name = parts[0]
    if (!name) {
      continue
    }
    const group = groups.get(name) ?? { directory: false, text: "", entries: new Map() }
    if (parts.length === 1) {
      group.text = text
    } else {
      group.directory = true
      group.entries.set(parts.slice(1).join("/"), text)
    }
    groups.set(name, group)
  }
  return [...groups]
}

/**
 * Creates a temporary file in the current directory and writes the content through its handle.
 * The identity returned is what placement checks the final entry against.
 * @internal
 */
function writeTempFile(text: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const name = `.tui-${randomBytes(8).toString("hex")}.tmp`
    let fd: number
    try {
      fd = openSync(
        name,
        constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_EXCL |
          ((constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0),
        0o600,
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        continue
      }
      throw error
    }
    try {
      writeFileSync(fd, text, "utf8")
      const stat = fstatSync(fd, { bigint: true })
      closeSync(fd)
      return { name, dev: stat.dev, ino: stat.ino }
    } catch (error) {
      try {
        closeSync(fd)
      } catch {}
      try {
        unlinkSync(name)
      } catch {}
      throw error
    }
  }
  throw new Error("could not create a temporary file")
}

/**
 * Writes one file into the current directory. The content goes through an exclusively created
 * handle, the entry is renamed into place, and its identity is checked afterwards. A symlink that
 * appears in the window is replaced by the rename or removed by the check, never followed.
 * @internal
 */
function placeText(
  name: string,
  text: string,
  beforeRename?: (name: string, temp: string) => void,
  label = name,
) {
  const temp = writeTempFile(text)
  try {
    if (pathExists(name)) {
      throw new Error(`refusing to overwrite ${label}`)
    }
    beforeRename?.(name, temp.name)
    renameSync(temp.name, name)
    let placed
    try {
      placed = lstatSync(name, { bigint: true })
    } catch {
      throw new Error(`refusing to write through ${name}: it changed`)
    }
    if (
      placed.isSymbolicLink() ||
      !placed.isFile() ||
      !sameIdentity({ dev: placed.dev, ino: placed.ino }, temp)
    ) {
      try {
        unlinkSync(name)
      } catch {}
      throw new Error(`refusing to write through ${name}: it changed`)
    }
  } catch (error) {
    try {
      unlinkSync(temp.name)
    } catch {}
    throw error
  }
}

/** Writes grouped files into the current directory, creating real subdirectories as needed. @internal */
function placeEntries(
  entries: Map<string, string>,
  beforeRename?: (name: string, temp: string) => void,
  label = "",
) {
  for (const [path, text] of entries) {
    const segments = path.split(/[\\/]+/).filter(Boolean)
    const name = segments.pop()
    if (!name) {
      continue
    }
    let depth = 0
    try {
      for (const segment of segments) {
        let stat
        try {
          stat = lstatSync(segment, { bigint: true })
        } catch {
          mkdirSync(segment)
          stat = lstatSync(segment, { bigint: true })
        }
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new Error(`refusing to overwrite ${segment}`)
        }
        const held = holdDirectory(segment)
        process.chdir(segment)
        depth++
        closeSync(held.fd)
        if (!sameIdentity(currentIdentity(), held.identity)) {
          throw new Error(`refusing to write through "${segment}": it changed`)
        }
      }
      placeText(name, text, beforeRename, label ? `${label}/${path}` : name)
    } finally {
      for (let index = 0; index < depth; index++) {
        process.chdir("..")
      }
    }
  }
}

/** Places a top-level directory, writing into it when it is a real directory. @internal */
function placeDirectory(
  name: string,
  entries: Map<string, string>,
  target: Identity,
  beforeRename?: (name: string, temp: string) => void,
) {
  beforeRename?.(name, "")
  let stat
  try {
    stat = lstatSync(name, { bigint: true })
  } catch {
    mkdirSync(name)
    stat = lstatSync(name, { bigint: true })
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`refusing to overwrite ${name}`)
  }
  const held = holdDirectory(name)
  process.chdir(name)
  try {
    if (!sameIdentity(currentIdentity(), held.identity)) {
      throw new Error(`refusing to write through "${name}": it changed`)
    }
    placeEntries(entries, beforeRename, name)
  } finally {
    process.chdir("..")
    closeSync(held.fd)
  }
  if (!sameIdentity(currentIdentity(), target)) {
    throw new Error(`refusing to write through "${name}": the project changed`)
  }
}

/** Refuses a scaffold before it writes anything when a destination already exists. @internal */
function assertPlaceableEntries(directory: string, label: string, entries: Map<string, string>) {
  for (const path of entries.keys()) {
    const segments = path.split(/[\\/]+/).filter(Boolean)
    let current = directory
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index]
      if (!segment) {
        continue
      }
      const next = join(current, segment)
      let stat
      try {
        stat = lstatSync(next, { bigint: true })
      } catch {
        break
      }
      const shown = `${label}/${segments.slice(0, index + 1).join("/")}`
      if (stat.isSymbolicLink()) {
        throw new Error(`refusing to write through ${shown}: it is a symbolic link`)
      }
      if (index === segments.length - 1) {
        throw new Error(`refusing to overwrite ${shown}`)
      }
      if (!stat.isDirectory()) {
        throw new Error(`refusing to overwrite ${shown}`)
      }
      current = next
    }
  }
}

/** Checks every scaffold destination before the first write. @internal */
function assertPlaceable(target: string, groups: [string, Group][]) {
  for (const [name, group] of groups) {
    const destination = join(target, name)
    if (!group.directory) {
      if (pathExists(destination)) {
        throw new Error(`refusing to overwrite ${name}`)
      }
      continue
    }
    let stat
    try {
      stat = lstatSync(destination, { bigint: true })
    } catch {
      continue
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`refusing to write through ${destination}: it is a symbolic link`)
    }
    if (!stat.isDirectory()) {
      throw new Error(`refusing to overwrite ${name}`)
    }
    assertPlaceableEntries(destination, name, group.entries)
  }
}

/** A package name from a directory, in lowercase with only the characters npm allows. @internal */
function nameOf(directory: string) {
  const name = basename(directory)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
  return name || "tui-app"
}

/** The files an example needs: its own, and the shared modules it imports. @internal */
async function exampleFiles(directory: string, name: string) {
  const file = exampleFile(directory, name)
  const shared = join(directory, "shared")
  if (!file || !existsSync(file)) {
    throw new Error(`no example named "${name}"`)
  }
  const text = await readFile(file, "utf8")
  const files = new Map<string, string>([["app.ts", toPackageImports(text)]])
  if (/["']\.\/shared\//.test(text) && existsSync(shared)) {
    const entries = (await readdir(shared, { withFileTypes: true })).filter(
      (entry) => entry.isFile() && entry.name.endsWith(".ts"),
    )
    await Promise.all(
      entries.map(async (entry) => {
        const source = await readFile(join(shared, entry.name), "utf8")
        files.set(join("shared", entry.name), toPackageImports(source))
      }),
    )
  }
  return files
}

/**
 * Writes `app.ts` and `package.json` to a directory, or copies an example's files. Refuses to
 * replace an existing file or write through a link. Returns the paths it wrote, relative to the
 * directory.
 * @internal
 */
async function scaffold(
  directory: string,
  options: {
    example?: string
    beforeRename?: (name: string, temp: string) => void
  } = {},
) {
  const target = resolve(directory)
  const files = new Map<string, string>()
  if (options.example) {
    const examples = examplesDirectory()
    if (!examples) {
      throw new Error("cannot find the examples")
    }
    for (const [path, text] of await exampleFiles(examples, options.example)) {
      files.set(path, text)
    }
  } else {
    files.set("app.ts", APP)
  }
  files.set("package.json", packageJson(nameOf(target)))

  const groups = groupFiles(files)
  assertPlaceable(target, groups)

  mkdirSync(target, { recursive: true })
  const originalCwd = process.cwd()
  let targetFd: number | undefined
  try {
    const held = holdDirectory(target)
    targetFd = held.fd
    process.chdir(target)
    if (!sameIdentity(currentIdentity(), held.identity)) {
      throw new Error(`refusing to write through ${target}: it changed`)
    }
    for (const [name, group] of groups) {
      if (group.directory) {
        placeDirectory(name, group.entries, held.identity, options.beforeRename)
      } else {
        placeText(name, group.text, options.beforeRename)
      }
    }
  } finally {
    try {
      process.chdir(originalCwd)
    } catch {
      // The process exits after init; a failed restore cannot affect the writes above.
    }
    if (targetFd !== undefined) {
      closeSync(targetFd)
    }
  }
  return [...files.keys()]
}

export { scaffold }
