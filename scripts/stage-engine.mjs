import { spawnSync } from 'node:child_process'
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile, copyFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const resources = join(root, 'src-tauri', 'resources')
const destination = join(resources, 'engine')
if (process.platform !== 'win32') throw new Error('The embedded packaging engine targets Windows.')

await mkdir(resources, { recursive: true })
if (await realpath(resources) !== resources) throw new Error('The resources folder must be inside the workspace.')
const existing = await lstat(destination).catch(cause => {
  if (cause.code !== 'ENOENT') throw cause
})
if (existing) {
  if (!existing.isDirectory() || await realpath(destination) !== destination) {
    throw new Error('The engine staging folder must be inside the workspace.')
  }
  await rm(destination, { recursive: true })
}

const staged = new Set()

async function manifest(packageDirectory) {
  try {
    return JSON.parse(await readFile(join(packageDirectory, 'package.json'), 'utf8'))
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause
  }
}

// Copy the runtime dependency tree from pnpm's locked, hoisted installation.
// Preserve nested versions and omit directory junctions from release resources.
async function copyDependencyTree(packageDirectory, metadata) {
  const dependencies = new Map([
    ...Object.keys(metadata.peerDependencies ?? {}).map(name => [name, false]),
    ...Object.keys(metadata.dependencies ?? {}).map(name => [name, true]),
    ...Object.keys(metadata.optionalDependencies ?? {}).map(name => [name, false]),
  ])
  for (const [name, required] of dependencies) {
    let dependencyDirectory
    let dependencyManifest
    for (let parent = packageDirectory; ; parent = dirname(parent)) {
      if (basename(parent) !== 'node_modules') {
        const candidate = join(parent, 'node_modules', name)
        const candidateManifest = await manifest(candidate)
        if (candidateManifest) {
          dependencyDirectory = candidate
          dependencyManifest = candidateManifest
          break
        }
      }
      if (parent === root) break
    }
    if (!dependencyDirectory) {
      if (required) throw new Error('Missing build dependency ' + name + '. Run pnpm install --frozen-lockfile.')
      continue
    }
    if (staged.has(dependencyDirectory)) continue
    staged.add(dependencyDirectory)
    if (await realpath(dependencyDirectory) !== dependencyDirectory) {
      throw new Error('Install dependencies with the project’s hoisted nodeLinker before staging.')
    }
    await cp(dependencyDirectory, join(destination, relative(root, dependencyDirectory)), {
      recursive: true,
      filter: source => basename(source) !== 'node_modules',
    })
    await copyDependencyTree(dependencyDirectory, dependencyManifest)
  }
}

const upstream = join(root, 'node_modules', 'pake-cli')
const upstreamManifest = await manifest(upstream)
if (upstreamManifest?.version !== '3.22.0') throw new Error('Run pnpm install --frozen-lockfile to install the pinned packaging engine.')
await copyDependencyTree(upstream, upstreamManifest)
await mkdir(join(destination, 'node_modules', '.bin'), { recursive: true })
await copyFile(join(root, 'node_modules', '.bin', 'tauri.cmd'), join(destination, 'node_modules', '.bin', 'tauri.cmd'))
await copyFile(join(root, 'engine', 'build.mjs'), join(destination, 'build.mjs'))
await copyFile(join(upstream, 'package.json'), join(destination, 'package.json'))
for (const entry of ['dist', 'src-tauri', 'LICENSE', 'LICENSE-EXCEPTION']) {
  await cp(join(upstream, entry), join(destination, entry), { recursive: true })
}

// The upstream Rust window already honors resizable. Expose it in the pinned CLI.
const cli = join(destination, 'dist', 'cli.js')
const source = await readFile(cli, 'utf8')
const heightOption = "        .option('--height <number>'"
if (source.split(heightOption).length !== 2 || !source.includes('resizable: options.resizable ?? true')) {
  throw new Error('The upstream resizable option adapter needs to be reviewed.')
}
const withResizable = "        .option('--no-resizable', 'Disable window resizing')\n" + heightOption
await writeFile(cli, source.replace(heightOption, withResizable))

const probe = spawnSync(process.execPath, [join(destination, 'build.mjs'), '--probe'], { cwd: destination, stdio: 'inherit' })
if (probe.status !== 0) throw probe.error ?? new Error('The staged engine is incomplete.')
