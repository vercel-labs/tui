import { createHash, randomBytes } from "node:crypto"
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import { gunzipSync } from "node:zlib"

// The only host tui downloads from. A release archive or a mirror is never used.
const REGISTRY = "https://registry.npmjs.org"
const BLOCK = 512
// The scriptc files a cache copy needs: its manifest, its launcher, and what the launcher imports.
const SCRIPTC_FILES = ["package.json", "launcher.mjs", "scripts"]

// A published version, exact: a name and version become a URL and a directory, so neither may
// carry a path, a query, or a range of its own.
const PUBLISHED_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

/** The npm registry: one version's metadata, and its packed tarball. @internal */
type Registry = {
  metadata: (name: string, version: string) => Promise<unknown>
  tarball: (name: string, version: string) => Promise<Buffer>
}

/** A published artifact's hash, as the registry records it. @internal */
type Integrity = { algorithm: "sha512" | "sha1"; value: string }

/** A published version a download needs: its name, and its exact version. @internal */
type PackageRequest = { name: string; version: string }

/** The Linux C library this process runs against, or null off Linux. */
function hostLibc() {
  if (process.platform !== "linux") {
    return null
  }
  const report = process.report?.getReport() as
    | { header?: { glibcVersionRuntime?: string }; sharedObjects?: string[] }
    | undefined
  if (report?.header?.glibcVersionRuntime) {
    return "glibc"
  }
  if (report?.sharedObjects?.some((path) => /(?:^|\/)ld-musl-|libc\.musl-/.test(path))) {
    return "musl"
  }
  // A statically linked Node has no libc in its process report.
  const architecture = process.arch === "arm64" ? "aarch64" : "x86_64"
  return existsSync(`/lib/ld-musl-${architecture}.so.1`) ? "musl" : null
}

/**
 * The package that holds the compiler for a host, named as npm publishes it. Throws for a host
 * scriptc has no compiler for.
 * @internal
 */
function nativePackageName(platform: string, architecture: string, libc: string | null) {
  if (platform === "darwin" && (architecture === "arm64" || architecture === "x64")) {
    return `@scriptc/cli-darwin-${architecture}`
  }
  if (platform === "win32" && architecture === "x64") {
    return "@scriptc/cli-win32-x64-msvc"
  }
  if (platform === "linux" && (architecture === "x64" || architecture === "arm64")) {
    if (libc !== "glibc" && libc !== "musl") {
      throw new Error("could not identify the Linux C library")
    }
    return `@scriptc/cli-linux-${architecture}-${libc === "musl" ? "musl" : "gnu"}`
  }
  throw new Error(`scriptc has no compiler for ${platform}-${architecture}`)
}

/** The package this host's compiler comes from, or null when this host has none. @internal */
function hostPackageName() {
  try {
    return nativePackageName(process.platform, process.arch, hostLibc())
  } catch {
    return null
  }
}

/** Where tui keeps downloaded toolchains: a per-user cache, outside the project. @internal */
function cacheRoot(env: NodeJS.ProcessEnv = process.env) {
  const base = env.XDG_CACHE_HOME
  if (base && base.trim()) {
    return join(base, "tui")
  }
  if (process.platform === "win32") {
    const local = env.LOCALAPPDATA
    return join(local && local.trim() ? local : join(homedir(), "AppData", "Local"), "tui", "Cache")
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", "tui")
  }
  return join(homedir(), ".cache", "tui")
}

/** The URL of one version's registry metadata. @internal */
function metadataUrl(name: string, version: string) {
  return `${REGISTRY}/${name.replace(/\//g, "%2f")}/${version}`
}

/** The URL of one version's tarball, as the registry serves it. @internal */
function tarballUrl(name: string, version: string) {
  const base = name.slice(name.lastIndexOf("/") + 1)
  return `${REGISTRY}/${name}/-/${base}-${version}.tgz`
}

/** The hash a registry version record publishes for its tarball, or null. @internal */
function integrityOf(metadata: unknown) {
  const dist = (metadata as { dist?: { integrity?: unknown; shasum?: unknown } } | null)?.dist
  const integrity = typeof dist?.integrity === "string" ? dist.integrity : ""
  // A record can carry several hashes ("sha512-... sha1-..."), strongest first.
  for (const entry of integrity.split(/\s+/)) {
    const separator = entry.indexOf("-")
    if (separator < 1) {
      continue
    }
    const algorithm = entry.slice(0, separator)
    if (algorithm === "sha512" || algorithm === "sha1") {
      return { algorithm, value: entry.slice(separator + 1) } as Integrity
    }
  }
  const shasum = typeof dist?.shasum === "string" ? dist.shasum.toLowerCase() : ""
  return /^[0-9a-f]{40}$/.test(shasum) ? ({ algorithm: "sha1", value: shasum } as Integrity) : null
}

/** The digest of a download, in the shape its registry hash is written. */
function digestOf(tarball: Buffer, integrity: Integrity) {
  const digest = createHash(integrity.algorithm).update(tarball).digest()
  return integrity.algorithm === "sha1" ? digest.toString("hex") : digest.toString("base64")
}

/**
 * Refuses a tarball that does not hash to what the registry published for it. A record with no
 * hash at all is refused too: there would be nothing to check the download against.
 * @internal
 */
function verifyIntegrity(tarball: Buffer, integrity: Integrity | null, label: string) {
  if (!integrity) {
    throw new Error(`the npm registry publishes no hash for ${label}, so tui cannot verify it`)
  }
  if (digestOf(tarball, integrity) !== integrity.value) {
    throw new Error(`the tarball for ${label} does not match the hash the npm registry publishes`)
  }
}

/** A numeric tar header field, read as octal. */
function octal(header: Buffer, start: number, length: number) {
  const text = header
    .subarray(start, start + length)
    .toString("utf8")
    .replace(/\0.*$/s, "")
    .trim()
  if (text === "") {
    return 0
  }
  const value = Number.parseInt(text, 8)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("the tarball has a malformed header")
  }
  return value
}

/** A text tar header field. */
function field(header: Buffer, start: number, length: number) {
  const raw = header.subarray(start, start + length)
  const end = raw.indexOf(0)
  return (end === -1 ? raw : raw.subarray(0, end)).toString("utf8")
}

/** Whether a path is a directory or inside it. */
function isInside(root: string, path: string) {
  return path === root || path.startsWith(root + sep)
}

/**
 * Whether a name segment means the directory above it. Windows drops trailing dots and spaces
 * from a name, which makes "..", "...", and ".. " the same parent there.
 */
function climbsOut(segment: string) {
  return /^[. ]+$/.test(segment)
}

/**
 * What a path is, or null when there is nothing there. A link is what it is, not what it points
 * at, which is what tells a directory the archive made from one it did not.
 */
function itemAt(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null
    }
    throw error
  }
}

/**
 * Refuses a path whose directory, at any depth below the destination, is not a directory the
 * archive made. An archive can make one entry a link and land the next entry through it, so an
 * entry is written only where every directory above it resolves, as a real path, to that same
 * directory under the destination. A directory that isn't there yet is made by `mkdirSync`, so
 * nothing above it can be a link.
 * @internal
 */
function entryParent(destination: string, path: string) {
  const root = resolve(destination)
  const inside = path.slice(root.length + 1)
  const segments = inside.split(sep).slice(0, -1)
  if (segments.length === 0) {
    return
  }
  let current = root
  for (const segment of segments) {
    const next = join(current, segment)
    const item = itemAt(next)
    if (!item) {
      return
    }
    if (item.isSymbolicLink()) {
      throw new Error(`the tarball writes through a link: ${inside}`)
    }
    if (!item.isDirectory()) {
      throw new Error(`the tarball writes through a file: ${inside}`)
    }
    current = next
  }
  // Every directory above the entry is there: where they really are is where the path to them
  // says, whether or not the destination is itself reached through a link of its own.
  if (realpathSync(current) !== join(realpathSync(root), relative(root, current))) {
    throw new Error(`the tarball writes through a link: ${inside}`)
  }
}

/**
 * Where an archive entry lands, or null for the archive's root directory. A name that is absolute
 * or climbs out of the destination is refused.
 * @internal
 */
function entryPath(destination: string, name: string) {
  const root = resolve(destination)
  const segments = name.split("/").filter((segment) => segment !== "")
  if (segments[0] === "package") {
    segments.shift()
  }
  if (segments.length === 0) {
    return null
  }
  if (name.startsWith("/") || segments.some(climbsOut)) {
    throw new Error(`the tarball has an entry outside its package: ${name}`)
  }
  const path = resolve(root, ...segments)
  if (!isInside(root, path)) {
    throw new Error(`the tarball has an entry outside its package: ${name}`)
  }
  return path
}

/**
 * Unpacks an npm tarball into a directory: files and directories, and nothing else. Executable
 * bits are kept, which is what makes a compiler downloaded this way runnable. A published
 * compiler package holds no link, so one that does is refused rather than made: no entry can be
 * written through a link when the archive makes none.
 * @internal
 */
function extractTarball(tarball: Buffer, destination: string) {
  const archive = gunzipSync(tarball)
  let offset = 0
  let written = 0
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK)
    if (header.every((byte) => byte === 0)) {
      offset += BLOCK
      continue
    }
    const prefix = field(header, 345, 155)
    const name = prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100)
    const size = octal(header, 124, 12)
    const mode = octal(header, 100, 8)
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156])
    if (offset + BLOCK + size > archive.length) {
      throw new Error(`the tarball ends inside ${name}`)
    }
    const body = archive.subarray(offset + BLOCK, offset + BLOCK + size)
    if (type === "5") {
      const path = entryPath(destination, name)
      if (path) {
        entryParent(destination, path)
        mkdirSync(path, { recursive: true })
      }
    } else if (type === "0" || type === " ") {
      const path = entryPath(destination, name)
      if (path) {
        entryParent(destination, path)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, body)
        chmodSync(path, (mode & 0o111) === 0 ? 0o644 : 0o755)
        written++
      }
    } else if (type === "2") {
      throw new Error(`the tarball has a link, which a compiler package has none of: ${name}`)
    } else {
      throw new Error(`the tarball has an entry type tui does not unpack: ${type}`)
    }
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK
  }
  return written
}

/** One HTTPS GET, or an error naming what was requested. */
async function fetchBytes(url: string, label: string) {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(
      `the npm registry answered ${response.status} ${response.statusText} for ${label}`,
    )
  }
  return Buffer.from(await response.arrayBuffer())
}

/** The npm registry over HTTPS. @internal */
function npmRegistry(): Registry {
  return {
    metadata: async (name, version) => {
      const body = await fetchBytes(metadataUrl(name, version), `${name}@${version}`)
      return JSON.parse(body.toString("utf8")) as unknown
    },
    tarball: async (name, version) =>
      await fetchBytes(tarballUrl(name, version), `${name}@${version}`),
  }
}

/**
 * Whether a name is one npm publishes: one segment, or a scope and a name. A name becomes a path
 * and a URL, so one that carries a path of its own is refused.
 * @internal
 */
function isPackageName(name: string) {
  const parts = name.split("/")
  if (parts.length > 2 || (parts.length === 2 && !parts[0].startsWith("@"))) {
    return false
  }
  return parts.every((part) => {
    const body = part.startsWith("@") ? part.slice(1) : part
    return /^[0-9A-Za-z._-]+$/.test(body) && !/^\.+$/.test(body)
  })
}

/**
 * Refuses a name and version that are not ones the registry publishes. Both are used as a
 * directory name, so a version that climbs out of the cache would land files anywhere.
 * @internal
 */
function checkPublished(name: string, version: string) {
  if (!isPackageName(name) || !PUBLISHED_VERSION.test(version)) {
    throw new Error(
      `${JSON.stringify(name)}@${JSON.stringify(version)} is not a package name and version tui downloads`,
    )
  }
}

/** The dependencies and hash a registry version record declares, checked against the request. */
function published(metadata: unknown, request: PackageRequest) {
  checkPublished(request.name, request.version)
  const record = metadata as { name?: unknown; version?: unknown; dependencies?: unknown } | null
  if (record?.name !== request.name || record.version !== request.version) {
    throw new Error(
      `the npm registry answered for something other than ${request.name}@${request.version}`,
    )
  }
  const dependencies: PackageRequest[] = []
  const declared = record.dependencies
  if (declared && typeof declared === "object") {
    for (const [name, range] of Object.entries(declared as Record<string, unknown>)) {
      if (!isPackageName(name)) {
        throw new Error(
          `${request.name}@${request.version} declares ${JSON.stringify(name)} as a dependency, which is not a package name`,
        )
      }
      if (typeof range !== "string" || !/^\d+\.\d+\.\d+$/.test(range)) {
        throw new Error(
          `${request.name}@${request.version} depends on ${name}@${String(range)}, which is not an exact version`,
        )
      }
      dependencies.push({ name, version: range })
    }
  }
  return { dependencies, integrity: integrityOf(metadata) }
}

/**
 * Downloads one published package and its dependencies into a node_modules tree, verifying each
 * tarball against the hash the registry publishes for it.
 * @internal
 */
async function downloadPackage(
  registry: Registry,
  request: PackageRequest,
  staging: string,
  depth: number,
): Promise<void> {
  const label = `${request.name}@${request.version}`
  if (depth > 3) {
    throw new Error(`${label} nests too deeply to download`)
  }
  const { dependencies, integrity } = published(
    await registry.metadata(request.name, request.version),
    request,
  )
  const tarball = await registry.tarball(request.name, request.version)
  verifyIntegrity(tarball, integrity, label)
  const destination = join(staging, "node_modules", ...request.name.split("/"))
  extractTarball(tarball, destination)
  const unpacked = JSON.parse(readFileSync(join(destination, "package.json"), "utf8")) as {
    name?: string
    version?: string
  }
  if (unpacked.name !== request.name || unpacked.version !== request.version) {
    throw new Error(
      `the tarball for ${label} holds ${String(unpacked.name)}@${String(unpacked.version)}`,
    )
  }
  // Each download finishes before a failure is reported: one still writing when another fails
  // would recreate the staging directory its caller has already removed.
  const failures: unknown[] = []
  await Promise.all(
    dependencies.map(async (dependency) => {
      try {
        await downloadPackage(registry, dependency, staging, depth + 1)
      } catch (error) {
        failures.push(error)
      }
    }),
  )
  if (failures.length > 0) {
    throw failures[0]
  }
}

/**
 * Fetches the native toolchain a package manager left out into the cache, where the installed
 * scriptc materializes its compiler from it. Returns the launcher to run.
 * @internal
 */
async function provisionToolchain(options: {
  scriptcDirectory: string
  packageName: string
  version: string
  env?: NodeJS.ProcessEnv
  registry?: Registry
  onDownload?: () => void
}) {
  const root = cacheRoot(options.env)
  checkPublished(options.packageName, options.version)
  const directory = join(root, `${options.packageName.replace(/\//g, "+")}@${options.version}`)
  const launcher = join(directory, "node_modules", "scriptc", "launcher.mjs")
  if (existsSync(launcher)) {
    return launcher
  }
  mkdirSync(root, { recursive: true })
  options.onDownload?.()
  const staging = `${directory}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`
  try {
    const copy = join(staging, "node_modules", "scriptc")
    for (const name of SCRIPTC_FILES) {
      const source = join(options.scriptcDirectory, name)
      if (existsSync(source)) {
        cpSync(source, join(copy, name), { recursive: true })
      }
    }
    if (!existsSync(join(copy, "package.json")) || !existsSync(join(copy, "launcher.mjs"))) {
      throw new Error("this scriptc has no launcher, so its compiler cannot be set up this way")
    }
    await downloadPackage(
      options.registry ?? npmRegistry(),
      { name: options.packageName, version: options.version },
      staging,
      0,
    )
    renameSync(staging, directory)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    // Another process may have finished the same download while this one ran.
    if (existsSync(launcher)) {
      return launcher
    }
    throw error
  }
  return launcher
}

export {
  cacheRoot,
  digestOf,
  downloadPackage,
  entryPath,
  extractTarball,
  hostLibc,
  hostPackageName,
  integrityOf,
  metadataUrl,
  nativePackageName,
  npmRegistry,
  provisionToolchain,
  published,
  tarballUrl,
  verifyIntegrity,
  type Integrity,
  type PackageRequest,
  type Registry,
}
