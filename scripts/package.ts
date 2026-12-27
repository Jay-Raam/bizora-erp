import { execFileSync, spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import { build } from "esbuild"

/**
 * Makes the folder that goes to a server: `pnpm package 1.0.0`. It holds the built app with only the
 * packages it needs, so a server never installs anything from the internet.
 *
 *   server.js      Next.js
 *   jobs.cjs       background work
 *   migrate.cjs    changes to the database, with the folder drizzle
 *   check-data.cjs proves that a database is whole
 */

const OUTPUT = "dist/keel"

async function main() {
  const version = process.argv[2] ?? ""
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Give a version, such as 1.0.0")
  rmSync("dist", { recursive: true, force: true })
  const next = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    stdio: "inherit",
    env: { ...process.env, KEEL_PACKAGE: version },
  })
  if (next.status !== 0) throw new Error("The build failed")

  // Next.js finds the packages that are needed by itself.
  cpSync(".next/standalone", OUTPUT, {
    recursive: true,
    filter: (source) => path.basename(source) !== "node_modules",
  })
  copyPackages(".next/standalone/node_modules/.pnpm")
  copyRenamed(".next/standalone/.next/node_modules")
  cpSync(".next/static", path.join(OUTPUT, ".next/static"), { recursive: true })
  if (existsSync("public"))
    cpSync("public", path.join(OUTPUT, "public"), { recursive: true })
  cpSync("drizzle", path.join(OUTPUT, "drizzle"), { recursive: true })
  cpSync("infra", path.join(OUTPUT, "infra"), { recursive: true })
  // Settings of this computer never leave it.
  for (const name of [".env", ".env.local", ".env.production", ".local"])
    rmSync(path.join(OUTPUT, name), { recursive: true, force: true })

  await build({
    entryPoints: {
      jobs: "src/jobs/index.ts",
      migrate: "scripts/migrate.ts",
      "check-data": "scripts/check-data.ts",
    },
    outdir: OUTPUT,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    conditions: ["react-server"],
    // Native code cannot be bundled, and the stand-in for Redis is only for development.
    external: ["@node-rs/argon2", "pg-native", "ioredis-mock", "sharp"],
    logLevel: "warning",
  })

  mkdirSync(OUTPUT, { recursive: true })
  writeFileSync(path.join(OUTPUT, "VERSION"), `${version}\n`)
  // Some packages hold programs for one kind of processor.
  writeFileSync(path.join(OUTPUT, "PROCESSOR"), `${process.platform} ${process.arch}\n`)
  checkForSecrets()
  execFileSync("tar", ["--create", "--gzip", "--file", "keel.tar.gz", "keel"], {
    cwd: "dist",
  })
  console.log(`dist/keel.tar.gz is version ${version}`)
}

/**
 * pnpm keeps each package in a folder of its own, joined by links. Here they all go into one folder
 * without links, which works on every system.
 */
function copyPackages(store: string) {
  const versions = new Map<string, string>()
  const copy = (folder: string, name: string) => {
    const source = path.join(folder, name)
    if (lstatSync(source).isSymbolicLink()) return
    if (name.startsWith("@") && !name.includes("/")) {
      for (const inner of readdirSync(source)) copy(folder, `${name}/${inner}`)
      return
    }
    const { version } = JSON.parse(
      readFileSync(path.join(source, "package.json"), "utf8")
    ) as { version: string }
    const known = versions.get(name)
    if (known && known !== version)
      throw new Error(`${name} is needed as ${known} and as ${version}`)
    versions.set(name, version)
    cpSync(source, path.join(OUTPUT, "node_modules", name), { recursive: true })
  }
  for (const entry of readdirSync(store)) {
    const folder = path.join(store, entry, "node_modules")
    // ".pnpm/node_modules" holds only links.
    if (entry === "node_modules" || !existsSync(folder)) continue
    for (const name of readdirSync(folder)) copy(folder, name)
  }
}

/** The build gives some packages a second name, such as "pino-e1ba1cd6", as a link to the first. */
function copyRenamed(folder: string) {
  if (!existsSync(folder)) return
  for (const name of readdirSync(folder)) {
    const source = path.join(folder, name)
    if (name.startsWith("@") && !lstatSync(source).isSymbolicLink()) copyRenamed(source)
    else
      cpSync(
        realpathSync(source),
        path.join(OUTPUT, path.relative(".next/standalone", source)),
        {
          recursive: true,
        }
      )
  }
}

/** The package may be copied around, so nothing private of this computer can be in it. */
function checkForSecrets() {
  if (!existsSync(".env.local")) return
  const key = /^ENCRYPTION_KEY=(.+)$/m.exec(readFileSync(".env.local", "utf8"))?.[1]
  if (!key) return
  const found = spawnSync("grep", ["-rlF", key, OUTPUT], { encoding: "utf8" }).stdout
  if (found) throw new Error(`The package holds a secret of this computer: ${found}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
