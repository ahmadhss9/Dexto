import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const directory = process.argv[2]
const engineDirectory = dirname(fileURLToPath(import.meta.url))

function run(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: 'ignore', ...options })
    child.once('error', reject)
    child.once('close', resolve)
  })
}

async function setupToolchain(env) {
  const rustBin = join(env.CARGO_HOME || join(homedir(), '.cargo'), 'bin')
  const key = Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'Path'
  env[key] = [dirname(process.execPath), rustBin, env[key]].filter(Boolean).join(delimiter)

  const cargo = await run('cargo.exe', ['--version'], { env }).catch(() => 1)
  if (cargo !== 0) {
    throw new Error('Install Rust with rustup, then try this build again. Use the default MSVC toolchain.')
  }
  const programFiles = env['ProgramFiles(x86)'] || env.ProgramFiles
  if (!env.VCToolsInstallDir && programFiles) {
    const vswhere = join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
    const component = process.arch === 'arm64'
      ? 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'
      : 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
    const available = await new Promise(resolve => {
      const probe = spawn(vswhere, ['-products', '*', '-latest', '-requires', component,
        '-property', 'installationPath'], { env, windowsHide: true })
      let found = false
      probe.stdout.on('data', chunk => { if (String(chunk).trim()) found = true })
      probe.once('error', () => resolve(false))
      probe.once('close', code => resolve(code === 0 && found))
    })
    if (!available) {
      throw new Error('Install the Desktop development with C++ workload and a Windows SDK in Visual Studio Installer, then try again.')
    }
  }
}

function logStream(stream, onLine) {
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  reader.on('line', line => {
    const clean = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f]/g, '')
    console.log(clean)
    onLine(clean)
  })
}

async function build() {
  if (process.platform !== 'win32') throw new Error('Windows is required to generate an MSI installer.')
  const cli = join(engineDirectory, 'dist', 'cli.js')
  if (process.argv.includes('--probe')) {
    const tauri = join(engineDirectory, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
    for (const args of [[cli, '--version'], [tauri, '--version']]) {
      if (await run(process.execPath, args, { stdio: 'inherit' }) !== 0) {
        throw new Error('The packaging engine could not be loaded.')
      }
    }
    await stat(join(engineDirectory, 'node_modules', '.bin', 'tauri.cmd'))
    return
  }
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  const draft = JSON.parse(input)
  const env = {
    ...process.env, CI: 'true', NO_COLOR: '1',
    CARGO_TARGET_DIR: join(directory, '..', '..', 'cargo-target'),
  }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  delete env.FORCE_COLOR
  delete env.GITHUB_ACTIONS
  console.log('Checking the Windows build tools.')
  await setupToolchain(env)

  const identifier = createHash('sha256').update(JSON.stringify([draft.url, draft.name])).digest('hex').slice(0, 20)
  const args = [
    cli, draft.url, '--name', draft.name, '--identifier', 'com.dexto.app.a' + identifier,
    '--width', String(draft.width), '--height', String(draft.height), '--json',
  ]
  const flags = [
    [!draft.resizable, '--no-resizable'], [draft.darkMode, '--dark-mode'],
    [draft.internalNavigation, '--force-internal-navigation'],
    [draft.newWindow, '--new-window'], [draft.enableFind, '--enable-find'],
    [draft.alwaysOnTop, '--always-on-top'],
  ]
  for (const [enabled, flag] of flags) if (enabled) args.push(flag)
  if (draft.icon) {
    const [header, data] = draft.icon.split(',')
    const icon = join(directory, header.includes('image/png') ? 'app.png' : 'app.ico')
    await writeFile(icon, Buffer.from(data, 'base64'))
    args.push('--icon', icon)
  }
  console.log('Building a Windows installer for ' + draft.name + '.')
  const stageWrites = new Map()
  const stage = key => {
    if (!stageWrites.has(key)) {
      stageWrites.set(key, writeFile(join(directory, key), '').catch(cause => {
        console.error('Could not update the build stage: ' + cause.message)
      }))
    }
  }
  let engineError
  const exit = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const onLine = line => {
      if (/\b(?:compiling|cargo build|building.*(?:app|binary))\b/i.test(line)) stage('compiling')
      if (/\b(?:bundling|candle\.exe|light\.exe|packaging.*msi)\b/i.test(line)) stage('packaging')
    }
    logStream(child.stdout, line => {
      try {
        const result = JSON.parse(line)
        if (result.ok === false && typeof result.error?.message === 'string') engineError = result.error.message
      } catch {
        onLine(line)
      }
    })
    logStream(child.stderr, onLine)
    child.once('error', reject)
    child.once('close', resolve)
  })
  await Promise.all(stageWrites.values())
  if (exit !== 0) throw new Error(engineError || 'Windows packaging failed. Review the build log for details.')
  const files = await readdir(process.cwd(), { withFileTypes: true })
  const installers = files.filter(file => file.isFile() && /\.msi$/i.test(file.name))
  if (installers.length !== 1 || !(await stat(join(process.cwd(), installers[0].name))).size) {
    throw new Error('The build did not produce a Windows MSI installer.')
  }
  await writeFile(join(directory, 'packaging'), '')
  await writeFile(join(directory, 'installer.txt'), installers[0].name)
  console.log('Installer ready: ' + installers[0].name)
}

await build().catch(cause => {
  console.error('Dexto error: ' + cause.message)
  process.exitCode = 1
})
