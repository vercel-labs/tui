import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { gzipSync } from "node:zlib"
import { addCommand, packageManager, rebuildCommand } from "../src/cli/package-manager.ts"
import {
  CommandError,
  findScriptc,
  resolveToolchain,
  runScriptc,
  SCRIPTC_VERSION,
} from "../src/cli/scriptc.ts"
import {
  cacheRoot,
  downloadPackage,
  entryPath,
  extractTarball,
  integrityOf,
  metadataUrl,
  nativePackageName,
  provisionToolchain,
  tarballUrl,
  verifyIntegrity,
  type Registry,
} from "../src/cli/toolchain.ts"

const root = mkdtempSync(join(tmpdir(), "tui-toolchain-"))
after(() => rmSync(root, { recursive: true, force: true }))

/** One tar header block, with the checksum tar readers expect. */
function tarHeader(
  name: string,
  size: number,
  options: { mode?: number; type?: string; linkname?: string; prefix?: string } = {},
) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, "utf8")
  header.write(`${(options.mode ?? 0o644).toString(8).padStart(7, "0")}\u0000`, 100, 8)
  header.write("0000000\u0000", 108, 8)
  header.write("0000000\u0000", 116, 8)
  header.write(`${size.toString(8).padStart(11, "0")}\u0000`, 124, 12)
  header.write("00000000000\u0000", 136, 12)
  header.write("        ", 148, 8)
  header.write(options.type ?? "0", 156, 1)
  if (options.linkname) {
    header.write(options.linkname, 157, 100, "utf8")
  }
  header.write("ustar\u0000\u000000", 257, 8)
  if (options.prefix) {
    header.write(options.prefix, 345, 155, "utf8")
  }
  let sum = 0
  for (const byte of header) {
    sum += byte
  }
  header.write(`${sum.toString(8).padStart(6, "0")}\u0000 `, 148, 8)
  return header
}

/** An npm-shaped tarball from a list of entries. */
function tarball(
  entries: {
    name: string
    body?: string
    mode?: number
    type?: string
    linkname?: string
    prefix?: string
  }[],
) {
  const blocks: Buffer[] = []
  for (const entry of entries) {
    const body = Buffer.from(entry.body ?? "", "utf8")
    blocks.push(tarHeader(entry.name, body.length, entry))
    blocks.push(body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

/** The publishable metadata for a tarball, with the hash npm records for it. */
function metadata(
  name: string,
  version: string,
  packed: Buffer,
  dependencies: Record<string, string> = {},
) {
  return {
    name,
    version,
    dependencies,
    dist: {
      integrity: `sha512-${createHash("sha512").update(packed).digest("base64")}`,
      shasum: createHash("sha1").update(packed).digest("hex"),
      tarball: `http://localhost/${name}/-/${name}-${version}.tgz`,
    },
  }
}

/** A registry that answers from memory, recording every request. */
function fakeRegistry(packages: Record<string, { metadata: unknown; tarball: Buffer }>) {
  const asked: string[] = []
  const registry: Registry = {
    metadata: async (name, version) => {
      asked.push(`${name}@${version}`)
      const entry = packages[`${name}@${version}`]
      if (!entry) {
        throw new Error(`the npm registry answered 404 Not Found for ${name}@${version}`)
      }
      return entry.metadata
    },
    tarball: async (name, version) => {
      asked.push(`${name}@${version} tarball`)
      const entry = packages[`${name}@${version}`]
      if (!entry) {
        throw new Error(`the npm registry answered 404 Not Found for ${name}@${version}`)
      }
      return entry.tarball
    },
  }
  return { asked, registry }
}

const host = process.platform === "darwin" ? `darwin-${process.arch}` : null

test("the package manager comes from the process, then a lockfile, then the manifest", () => {
  const directory = join(root, "manager")
  mkdirSync(directory, { recursive: true })
  assert.equal(packageManager(directory, {}), "npm")
  for (const [agent, expected] of [
    ["npm/11.21.3 node/v24.24.0 linux x64", "npm"],
    ["pnpm/11.29.1 npm/? node/v24.24.0 linux x64", "pnpm"],
    ["yarn/4.5.0 npm/? node/v24.24.0 linux x64 workspaces/false", "yarn"],
    ["bun/1.2.0 npm/? node/v24.24.0 linux x64", "bun"],
  ] as const) {
    assert.equal(packageManager(directory, { npm_config_user_agent: agent }), expected)
  }
  writeFileSync(join(directory, "pnpm-lock.yaml"), "lockfileVersion: 9\n")
  assert.equal(packageManager(directory, {}), "pnpm")
  assert.equal(
    packageManager(directory, { npm_config_user_agent: "npm/11.21.3 node/v24.24.0" }),
    "npm",
  )
  rmSync(join(directory, "pnpm-lock.yaml"))
  writeFileSync(join(directory, "bun.lock"), "")
  assert.equal(packageManager(directory, {}), "bun")
  rmSync(join(directory, "bun.lock"))
  writeFileSync(join(directory, "package.json"), '{"packageManager": "yarn@4.5.0"}\n')
  assert.equal(packageManager(directory, {}), "yarn")
})

test("hints give each package manager its own command", () => {
  assert.equal(addCommand("npm"), "npm install -D scriptc")
  assert.equal(addCommand("pnpm"), "pnpm add -D scriptc")
  assert.equal(addCommand("yarn"), "yarn add -D scriptc")
  assert.equal(addCommand("bun"), "bun add -d scriptc")
  assert.equal(rebuildCommand("pnpm"), "pnpm approve-builds, then pnpm rebuild scriptc")
  assert.equal(rebuildCommand("npm"), "npm rebuild scriptc")
  assert.equal(rebuildCommand("yarn"), null)
  assert.equal(rebuildCommand("bun"), null)
})

test("the native package name follows the host", () => {
  assert.equal(nativePackageName("linux", "x64", "glibc"), "@scriptc/cli-linux-x64-gnu")
  assert.equal(nativePackageName("linux", "arm64", "musl"), "@scriptc/cli-linux-arm64-musl")
  assert.equal(nativePackageName("darwin", "arm64", null), "@scriptc/cli-darwin-arm64")
  assert.equal(nativePackageName("darwin", "x64", null), "@scriptc/cli-darwin-x64")
  assert.equal(nativePackageName("win32", "x64", null), "@scriptc/cli-win32-x64-msvc")
  assert.throws(() => nativePackageName("linux", "x64", null), /C library/)
  assert.throws(() => nativePackageName("freebsd", "x64", null), /no compiler for freebsd-x64/)
  assert.equal(cacheRoot({ XDG_CACHE_HOME: "/tmp/cache" }), join("/tmp/cache", "tui"))
})

test("registry URLs and published hashes", () => {
  assert.equal(
    metadataUrl("@scriptc/cli-linux-x64-gnu", "0.6.0"),
    "https://registry.npmjs.org/@scriptc%2fcli-linux-x64-gnu/0.6.0",
  )
  assert.equal(
    tarballUrl("@scriptc/cli-linux-x64-gnu", "0.6.0"),
    "https://registry.npmjs.org/@scriptc/cli-linux-x64-gnu/-/cli-linux-x64-gnu-0.6.0.tgz",
  )
  assert.equal(
    tarballUrl("scriptc", "0.6.0"),
    "https://registry.npmjs.org/scriptc/-/scriptc-0.6.0.tgz",
  )
  assert.deepEqual(integrityOf({ dist: { integrity: "sha512-abc", shasum: "f".repeat(40) } }), {
    algorithm: "sha512",
    value: "abc",
  })
  assert.deepEqual(integrityOf({ dist: { shasum: "A".repeat(40) } }), {
    algorithm: "sha1",
    value: "a".repeat(40),
  })
  assert.equal(integrityOf({ dist: {} }), null)
  assert.equal(integrityOf(null), null)

  const packed = Buffer.from("compiler")
  const good = integrityOf({
    dist: { integrity: `sha512-${createHash("sha512").update(packed).digest("base64")}` },
  })
  assert.doesNotThrow(() => verifyIntegrity(packed, good, "x@1.0.0"))
  assert.throws(
    () => verifyIntegrity(Buffer.from("other"), good, "x@1.0.0"),
    /does not match the hash/,
  )
  assert.throws(() => verifyIntegrity(packed, null, "x@1.0.0"), /publishes no hash/)
})

test("a tarball unpacks with its modes and long names", () => {
  const destination = join(root, "unpack")
  const packed = tarball([
    { name: "package/package.json", body: '{"name": "x", "version": "1.0.0"}\n' },
    { name: "package/dist/bin/compiler", body: "#!/bin/sh\n", mode: 0o755 },
    { name: "package/dist/lib/readme.md", body: "readme\n" },
    {
      name: "deep.txt",
      prefix: `package/dist/lib/nested/${"d".repeat(60)}`,
      body: "deep\n",
    },
  ])
  assert.equal(extractTarball(packed, destination), 4)
  assert.equal(
    readFileSync(join(destination, "package.json"), "utf8"),
    '{"name": "x", "version": "1.0.0"}\n',
  )
  const compiler = join(destination, "dist", "bin", "compiler")
  assert.equal(statSync(compiler).mode & 0o111, 0o111)
  assert.equal(statSync(join(destination, "dist", "lib", "readme.md")).mode & 0o111, 0)
  assert.equal(
    readFileSync(join(destination, "dist", "lib", "nested", "d".repeat(60), "deep.txt"), "utf8"),
    "deep\n",
  )
  assert.equal(entryPath(destination, "package/"), null)
  assert.throws(() => entryPath(destination, "package/../../etc/passwd"), /outside its package/)
  assert.throws(() => entryPath(destination, "/etc/passwd"), /outside its package/)
})

test("a tarball that leaves its package behind is refused", () => {
  const destination = join(root, "escape")
  mkdirSync(destination, { recursive: true })
  assert.throws(
    () => extractTarball(tarball([{ name: "package/../../escaped", body: "no\n" }]), destination),
    /outside its package/,
  )
  assert.equal(existsSync(join(root, "escaped")), false)
})

test("an entry name Windows would read as a parent directory is refused", () => {
  const destination = join(root, "windows-escape")
  for (const name of [
    "package/../escaped",
    "package/../",
    "package/.. /escaped",
    "package/.../escaped",
    "package/. /escaped",
    "package/./escaped",
  ]) {
    assert.throws(() => entryPath(destination, name), /outside its package/, name)
  }
  assert.throws(
    () => extractTarball(tarball([{ name: "package/... /escaped", body: "no\n" }]), destination),
    /outside its package/,
  )
  assert.equal(existsSync(join(root, "windows-escape")), false)
})

test("a link in a tarball is refused, so no entry is written through one", () => {
  const destination = join(root, "dir-link")
  mkdirSync(destination, { recursive: true })
  const packed = tarball([
    { name: "package/dir", type: "2", linkname: "." },
    { name: "package/dir/escaped.txt", body: "no\n" },
  ])
  assert.throws(() => extractTarball(packed, destination), /has a link/)
  assert.equal(existsSync(join(destination, "escaped.txt")), false, "not where the link points")
  assert.equal(existsSync(join(destination, "dir", "escaped.txt")), false)
})

test("a chain of links in a tarball is refused at its first link", () => {
  const destination = join(root, "link-chain")
  mkdirSync(destination, { recursive: true })
  const packed = tarball([
    { name: "package/a", type: "2", linkname: "b" },
    { name: "package/b", type: "2", linkname: "c" },
    { name: "package/c", type: "2", linkname: "." },
    { name: "package/a/escaped.txt", body: "no\n" },
  ])
  assert.throws(() => extractTarball(packed, destination), /has a link/)
  assert.equal(existsSync(join(destination, "escaped.txt")), false)
  assert.equal(existsSync(join(destination, "a", "escaped.txt")), false)
})

test("a link that points outside the package is refused as a link", () => {
  const destination = join(root, "link-target")
  mkdirSync(destination, { recursive: true })
  for (const linkname of ["../outside", "dir/../../outside", "/etc/passwd"]) {
    const packed = tarball([{ name: "package/esc", type: "2", linkname }])
    assert.throws(() => extractTarball(packed, destination), /has a link/, linkname)
  }
  assert.equal(existsSync(join(root, "outside")), false)
})

test("a link already at the destination is not written through", () => {
  const destination = join(root, "existing-link")
  const outside = join(root, "existing-link-outside")
  mkdirSync(destination, { recursive: true })
  mkdirSync(outside, { recursive: true })
  symlinkSync(outside, join(destination, "sub"))
  assert.throws(
    () => extractTarball(tarball([{ name: "package/sub/escaped.txt", body: "no\n" }]), destination),
    /writes through a link/,
  )
  assert.equal(existsSync(join(outside, "escaped.txt")), false)
})

test("a package name that carries a path of its own is refused", async () => {
  const staging = join(root, "names", "staging")
  mkdirSync(staging, { recursive: true })
  const parent = "@scriptc/cli-linux-x64-gnu"
  const packed = tarball([
    { name: "package/package.json", body: `{"name": "${parent}", "version": "1.0.0"}\n` },
  ])
  const cases = ["../escape", "@evil/../escape", "@evil/../../escape", "..", "a/b/c"]
  await Promise.all(
    cases.map(async (name) => {
      const { registry } = fakeRegistry({
        [`${parent}@1.0.0`]: {
          metadata: metadata(parent, "1.0.0", packed, { [name]: "1.0.0" }),
          tarball: packed,
        },
      })
      await assert.rejects(
        () => downloadPackage(registry, { name: parent, version: "1.0.0" }, staging, 0),
        /not a package name/,
        name,
      )
    }),
  )
  assert.equal(existsSync(join(root, "names", "escape")), false)
})

test("a version that is not exact is refused before it becomes a directory", async () => {
  const project = join(root, "version-project")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(
    join(scriptc, "package.json"),
    '{"name": "scriptc", "version": "0.6.0", "bin": {"scriptc": "launcher.mjs"}}\n',
  )
  writeFileSync(join(scriptc, "launcher.mjs"), "// the real launcher\n")
  const cache = join(root, "version-cache")
  const { registry } = fakeRegistry({})
  const versions = ["../../escaped", "0.6.0 || 0.7.0", "latest", "0.6.0/../.."]
  await Promise.all(
    versions.map(async (version) => {
      await assert.rejects(
        () =>
          provisionToolchain({
            scriptcDirectory: scriptc,
            packageName: "@scriptc/cli-linux-x64-gnu",
            version,
            env: { PATH: "", XDG_CACHE_HOME: cache },
            registry,
          }),
        /not a package name and version/,
        version,
      )
    }),
  )
  assert.equal(existsSync(join(root, "escaped")), false)
  assert.equal(existsSync(join(cache, "tui")), false)
})

test("a missing platform package is downloaded once, then reused", async () => {
  const project = join(root, "download-project")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(join(project, "package.json"), '{"name": "app", "type": "module"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    `{"name": "scriptc", "version": "${SCRIPTC_VERSION}", "bin": {"scriptc": "launcher.mjs"}}\n`,
  )
  writeFileSync(
    join(scriptc, "launcher.mjs"),
    "// the real launcher: it materializes the compiler\n",
  )

  const cache = join(root, "cache")
  const env = { PATH: "", XDG_CACHE_HOME: cache }
  const tool = findScriptc({ cwd: project, env })
  assert.equal(tool.command, join(scriptc, "launcher.mjs"))
  assert.notEqual(tool.missing, null, "the platform package is missing, so tui downloads it")

  const name = tool.missing?.packageName ?? ""
  const version = tool.missing?.version ?? ""
  const platform = tarball([
    { name: "package/package.json", body: `{"name": "${name}", "version": "${version}"}\n` },
    { name: "package/dist/bin/scriptc", body: "\0binary\n", mode: 0o755 },
  ])
  const llvmName = `${name.replace(/^@scriptc\//, "@scriptc/llvm-")}`
  const llvm = tarball([
    { name: "package/package.json", body: `{"name": "${llvmName}", "version": "${version}"}\n` },
  ])
  const { asked, registry } = fakeRegistry({
    [`${name}@${version}`]: {
      metadata: metadata(name, version, platform, { [llvmName]: version }),
      tarball: platform,
    },
    [`${llvmName}@${version}`]: { metadata: metadata(llvmName, version, llvm), tarball: llvm },
  })

  const first = await provisionToolchain({
    scriptcDirectory: scriptc,
    packageName: name,
    version,
    env,
    registry,
  })
  const directory = join(cache, "tui", `${name.replace(/\//g, "+")}@${version}`)
  assert.equal(first, join(directory, "node_modules", "scriptc", "launcher.mjs"))
  assert.equal(readFileSync(first, "utf8"), "// the real launcher: it materializes the compiler\n")
  assert.ok(
    existsSync(join(directory, "node_modules", ...name.split("/"), "dist", "bin", "scriptc")),
  )
  assert.ok(existsSync(join(directory, "node_modules", ...llvmName.split("/"), "package.json")))
  assert.deepEqual(
    readdirSync(cache).filter((entry) => entry.includes(".tmp-")),
    [],
    "the staging directory is renamed into place",
  )

  // A second run reads the cache and asks the registry for nothing.
  const before = asked.length
  assert.equal(
    await provisionToolchain({
      scriptcDirectory: scriptc,
      packageName: name,
      version,
      env,
      registry,
    }),
    first,
  )
  assert.equal(asked.length, before)

  // A hash that does not match leaves no cache entry behind.
  const lying = fakeRegistry({
    [`${name}@${version}`]: {
      metadata: {
        ...metadata(name, version, platform, {}),
        dist: { integrity: "sha512-AAAA", tarball: "x" },
      },
      tarball: platform,
    },
  })
  rmSync(directory, { recursive: true, force: true })
  await assert.rejects(
    provisionToolchain({
      scriptcDirectory: scriptc,
      packageName: name,
      version,
      env,
      registry: lying.registry,
    }),
    /does not match the hash the npm registry publishes/,
  )
  assert.equal(existsSync(join(directory, "node_modules", "scriptc", "launcher.mjs")), false)
  assert.deepEqual(
    readdirSync(join(cache, "tui")).filter((entry) => entry.includes(".tmp-")),
    [],
  )
})

test("runScriptc downloads the toolchain a package manager skipped, then runs it", async () => {
  const project = join(root, "run-project")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(join(project, "package.json"), '{"name": "app"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    `{"name": "scriptc", "version": "${SCRIPTC_VERSION}", "bin": {"scriptc": "launcher.mjs"}}\n`,
  )
  const log = join(project, "launcher.log")
  writeFileSync(
    join(scriptc, "launcher.mjs"),
    `import { appendFileSync } from "node:fs"\nappendFileSync(${JSON.stringify(log)}, \`${'${process.argv.slice(2).join(" ")}'}\\n\`)\nprocess.exitCode = 9\n`,
  )

  const cache = join(root, "run-cache")
  const env = { PATH: "", XDG_CACHE_HOME: cache }
  const tool = findScriptc({ cwd: project, env })
  const name = tool.missing?.packageName ?? ""
  const version = tool.missing?.version ?? ""
  const platform = tarball([
    { name: "package/package.json", body: `{"name": "${name}", "version": "${version}"}\n` },
  ])
  const { registry } = fakeRegistry({
    [`${name}@${version}`]: { metadata: metadata(name, version, platform), tarball: platform },
  })

  const code = await runScriptc(tool, ["build", "app.ts"], { cwd: project, env, registry })
  assert.equal(code, 9)
  assert.equal(readFileSync(log, "utf8"), "build app.ts\n")

  // The tool that ran is the one in the cache, not the project's launcher.
  const resolved = await resolveToolchain(tool, { env, registry })
  assert.match(resolved.command, /cache/)
  assert.equal(resolved.missing, null)
})

test("a scriptc with no launcher is reported instead of downloaded", async () => {
  const project = join(root, "no-launcher")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(join(project, "package.json"), '{"name": "app"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    `{"name": "scriptc", "version": "${SCRIPTC_VERSION}", "scripts": {"postinstall": "node scripts/install-native.mjs"}}\n`,
  )
  const cache = join(root, "no-launcher-cache")
  const env = { PATH: "", XDG_CACHE_HOME: cache }
  // scriptc 0.5 installed its compiler in a postinstall script, so it has no launcher to reuse.
  assert.throws(
    () => findScriptc({ cwd: project, env }),
    /scriptc is installed but its compiler is missing\. Run: npm rebuild scriptc/,
  )
  await assert.rejects(
    provisionToolchain({
      scriptcDirectory: scriptc,
      packageName: "scriptc",
      version: SCRIPTC_VERSION,
      env,
      registry: fakeRegistry({}).registry,
    }),
    /no launcher/,
  )
  assert.deepEqual(readdirSync(join(cache, "tui")), [], "nothing is left in the cache")
})

test("a failed download says what could not be fetched", async () => {
  const project = join(root, "failed-download")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(join(project, "package.json"), '{"name": "app"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    `{"name": "scriptc", "version": "${SCRIPTC_VERSION}", "bin": {"scriptc": "launcher.mjs"}}\n`,
  )
  writeFileSync(join(scriptc, "launcher.mjs"), "// launcher\n")
  const tool = findScriptc({ cwd: project, env: { PATH: "", XDG_CACHE_HOME: join(root, "f") } })
  const name = tool.missing?.packageName ?? ""
  await assert.rejects(
    runScriptc(tool, ["build"], {
      cwd: project,
      env: { PATH: "", XDG_CACHE_HOME: join(root, "failed-cache") },
      registry: fakeRegistry({}).registry,
    }),
    (error: unknown) =>
      error instanceof CommandError &&
      error.message.startsWith(`could not download ${name}@${SCRIPTC_VERSION}`) &&
      /404/.test(error.message),
  )
})

test("a dependency that fails while another is pending leaves no staging directory", async () => {
  const project = join(root, "partial-failure")
  const scriptc = join(project, "node_modules", "scriptc")
  mkdirSync(scriptc, { recursive: true })
  writeFileSync(join(project, "package.json"), '{"name": "app"}\n')
  writeFileSync(
    join(scriptc, "package.json"),
    `{"name": "scriptc", "version": "${SCRIPTC_VERSION}", "bin": {"scriptc": "launcher.mjs"}}\n`,
  )
  writeFileSync(join(scriptc, "launcher.mjs"), "// launcher\n")

  const cache = join(root, "partial-cache")
  const env = { PATH: "", XDG_CACHE_HOME: cache }
  const name = "scriptc"
  const version = SCRIPTC_VERSION
  const platform = tarball([
    { name: "package/package.json", body: `{"name": "${name}", "version": "${version}"}\n` },
  ])
  const slowName = "@scriptc/llvm-slow"
  const slow = tarball([
    { name: "package/package.json", body: `{"name": "${slowName}", "version": "${version}"}\n` },
  ])
  // The broken dependency fails at once, while the slow one still waits on its tarball.
  const registry: Registry = {
    metadata: async (asked) => {
      if (asked === name) {
        return metadata(name, version, platform, {
          "@scriptc/llvm-broken": version,
          [slowName]: version,
        })
      }
      if (asked === slowName) {
        return metadata(slowName, version, slow)
      }
      return metadata(asked, version, Buffer.alloc(0))
    },
    tarball: async (asked) => {
      if (asked === name) {
        return platform
      }
      if (asked === slowName) {
        await new Promise((resolve) => {
          setTimeout(resolve, 25)
        })
        return slow
      }
      throw new Error(`the npm registry answered 404 Not Found for ${asked}@${version}`)
    },
  }

  await assert.rejects(
    provisionToolchain({ scriptcDirectory: scriptc, packageName: name, version, env, registry }),
    /404 Not Found for @scriptc\/llvm-broken/,
  )
  // Time for a download still running at the failure to write what it held.
  await new Promise((resolve) => {
    setTimeout(resolve, 100)
  })
  assert.deepEqual(
    readdirSync(join(cache, "tui")).filter((entry) => entry.includes(".tmp-")),
    [],
    "a download still running when another fails leaves nothing in the cache",
  )
})

test("the mac host has its own native package", { skip: host === null }, () => {
  assert.equal(nativePackageName("darwin", process.arch, null), `@scriptc/cli-${host}`)
})
