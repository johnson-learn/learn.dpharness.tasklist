#!/usr/bin/env node
// Repository-level release gates that complement the behavioral test suite.
// Pure Node.js built-ins so this runs before/without loading plugin code or deps.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let checks = 0

function check(condition, message) {
  if (!condition) throw new Error(message)
  checks += 1
  console.log(`PASS ${String(checks).padStart(2, '0')} | ${message}`)
}
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8')
}
function exists(rel) {
  return fs.existsSync(path.join(root, rel))
}
function isFile(rel) {
  return exists(rel) && fs.statSync(path.join(root, rel)).isFile()
}
function walk(dir, result = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, result)
    else if (entry.isFile()) result.push(full)
  }
  return result
}
function leafKeys(value, prefix = '', out = []) {
  if (Array.isArray(value)) {
    out.push(prefix)
    return out
  }
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value).sort()) {
      leafKeys(value[key], prefix ? `${prefix}.${key}` : key, out)
    }
    return out
  }
  out.push(prefix)
  return out
}
function parseJson(text, label) {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}
function command(file, args, options = {}) {
  const result = spawnSync(file, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, npm_config_loglevel: 'error', NO_COLOR: '1' },
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  })
  if (result.error) throw result.error
  return result
}

try {
  // 1. Syntax: every checked-in JS module must at least parse under the supported Node.
  const jsFiles = walk(root)
    .filter((file) => /\.(?:mjs|js|cjs)$/i.test(file))
    .map((file) => path.relative(root, file).replaceAll('\\', '/'))
    .sort()
  check(jsFiles.includes('index.js') && jsFiles.includes('client.js'), 'both plugin entry modules are present')
  for (const rel of jsFiles) {
    const result = command(process.execPath, ['--check', path.join(root, rel)])
    check(result.status === 0, `syntax: ${rel}`)
  }

  // 2. Metadata and dependency reproducibility.
  const pkg = parseJson(read('package.json'), 'package.json')
  const lock = parseJson(read('package-lock.json'), 'package-lock.json')
  check(pkg.name === 'dsh-task-window-popup', 'package name is dsh-task-window-popup')
  check(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version), `package version is valid semver: ${pkg.version}`)
  check(pkg.type === 'module' && pkg.engines?.node === '>=20', 'ESM and the declared Node >=20 floor are unchanged')
  check(Object.keys(pkg.dependencies ?? {}).length === 0, 'no runtime npm dependencies are bundled')
  const deps = Object.entries(pkg.devDependencies ?? {})
  check(deps.length > 0 && deps.every(([, version]) => /^\d+\.\d+\.\d+$/.test(version)), 'devDependencies are pinned to exact versions')
  check(lock.lockfileVersion === 3, 'package-lock.json uses lockfileVersion 3')
  check(lock.name === pkg.name && lock.version === pkg.version, 'lockfile package identity matches package.json')
  check(lock.packages?.['']?.name === pkg.name && lock.packages?.['']?.version === pkg.version, 'lockfile root version matches package.json')
  for (const [name, version] of deps) {
    const locked = lock.packages?.[`node_modules/${name}`]?.version
    check(locked === version, `lockfile pins ${name}@${version}`)
  }
  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    if (!key.includes('*')) check(isFile(target), `export ${key} -> ${target}`)
  }
  check(pkg.exports?.['./locale/*.json'] === './locale/*.json' && fs.readdirSync(path.join(root, 'locale')).some((name) => name.endsWith('.json')), 'locale wildcard export maps to locale files')
  check(pkg.dsh?.bundle?.patch === './cordis.patch.yml' && isFile(pkg.dsh.bundle.patch), 'DSH bundle patch exists')
  check(pkg.dsh?.client?.platform === 'web' && pkg.dsh.client.immediately === true && Array.isArray(pkg.dsh.client.inject) && pkg.dsh.client.inject.length >= 3, 'DSH client entry metadata is complete')
  check(isFile('cordis.patch.yml') && /name:\s*dsh-task-window-popup\b/.test(read('cordis.patch.yml')), 'Cordis patch references the actual package name')

  // 3. Localization/parity and documentation assets.
  const en = parseJson(read('locale/en.json'), 'locale/en.json')
  const zh = parseJson(read('locale/zh.json'), 'locale/zh.json')
  const enKeys = leafKeys(en).sort()
  const zhKeys = leafKeys(zh).sort()
  check(enKeys.length > 0 && JSON.stringify(enKeys) === JSON.stringify(zhKeys), `locale leaf keys match (${enKeys.length} keys)`)
  for (const [name, locale] of [['en', en], ['zh', zh]]) {
    check(typeof locale.meta?.title === 'string' && locale.meta.title.trim().length > 0, `${name} metadata title is present`)
    check(typeof locale.meta?.description === 'string' && locale.meta.description.trim().length > 0, `${name} metadata description is present`)
    check(typeof locale.meta?.detail === 'string' && isFile(locale.meta.detail), `${name} detail markdown exists: ${locale.meta?.detail}`)
  }
  const markdown = ['README.md', 'docs/DETAIL.md', 'docs/DETAIL.zh.md']
  for (const rel of markdown) {
    const text = read(rel)
    const baseDir = path.posix.dirname(rel)
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const raw = match[1].trim().split(/\s+["']/)[0].replace(/^<|>$/g, '')
      if (!raw || raw.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue
      const target = raw.split('#')[0]
      const normalized = path.posix.normalize(path.posix.join(baseDir, decodeURIComponent(target)))
      check(isFile(normalized), `${rel} local link exists: ${raw}`)
    }
  }
  const screenshots = parseJson(read('screenshots.json'), 'screenshots.json')
  check(Array.isArray(screenshots) && screenshots.length >= 2 && screenshots.length <= 3, 'screenshots.json lists 2–3 marketplace previews')
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  for (const rel of screenshots) {
    check(typeof rel === 'string' && isFile(rel), `screenshot exists: ${rel}`)
    const bytes = fs.readFileSync(path.join(root, rel))
    check(bytes.length > 8 && bytes.subarray(0, 8).equals(pngSignature), `screenshot is PNG: ${rel}`)
    const width = bytes.readUInt32BE(16)
    const height = bytes.readUInt32BE(20)
    check(width >= 800 && height >= 450 && width <= 4096 && height <= 4096, `screenshot dimensions are reasonable: ${rel} ${width}x${height}`)
    check(bytes.length <= 3 * 1024 * 1024, `screenshot stays below 3 MiB: ${rel}`)
  }
  check(isFile('LICENSE') && /MIT License/.test(read('LICENSE')), 'MIT license text is present')

  // 4. Release artifact allowlist: tests/CI tooling and local state never ship.
  // Invoke npm's JS entry through Node itself. Spawning npm.cmd directly from
  // Node is refused on Windows (EINVAL); running the CLI avoids shell quoting.
  const npmArgs = ['pack', '--dry-run', '--json', '--ignore-scripts']
  const npmEntry = process.env.npm_execpath
  const packed = npmEntry && fs.existsSync(npmEntry)
    ? command(process.execPath, [npmEntry, ...npmArgs])
    : process.platform === 'win32'
      ? command(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm pack --dry-run --json --ignore-scripts'])
      : command('npm', npmArgs)
  check(packed.status === 0, `npm pack --dry-run exits cleanly${packed.stderr.trim() ? `: ${packed.stderr.trim().slice(0, 200)}` : ''}`)
  const parsedPack = parseJson(packed.stdout.trim(), 'npm pack --dry-run JSON')
  // npm has returned both an array and a { "package-name": report } map
  // across supported npm versions; normalize both shapes.
  const reports = Array.isArray(parsedPack) ? parsedPack : Object.values(parsedPack)
  check(reports.length === 1 && reports[0]?.files !== undefined, 'npm pack produced exactly one dry-run report')
  const report = reports[0]
  const packedFiles = report.files.map((entry) => entry.path.replaceAll('\\', '/')).sort()
  const expectedFiles = [
    'LICENSE', 'README.md', 'client.js', 'cordis.patch.yml', 'docs/DETAIL.md', 'docs/DETAIL.zh.md',
    'docs/preview-2.png', 'docs/preview.png', 'icon.svg', 'index.js', 'locale/en.json', 'locale/zh.json',
    'package.json', 'screenshots.json',
  ].sort()
  check(JSON.stringify(packedFiles) === JSON.stringify(expectedFiles), `npm tarball contains exactly the ${expectedFiles.length} intended files`)
  check(!packedFiles.some((file) => /^(?:node_modules|tests|scripts|\.github|\.git)\//.test(file) || /(?:^|\/)\.env/.test(file)), 'npm tarball excludes tests, CI scripts, dependencies and env files')
  check(report.size > 0 && report.size <= 4 * 1024 * 1024 && report.unpackedSize > 0, `npm tarball size is sane: ${report.size} bytes packed / ${report.unpackedSize} bytes unpacked`)

  // 5. CI workflow keeps the supported runtime matrix and always-on PR triggers.
  const workflow = read('.github/workflows/test.yml')
  check(/^\s*pull_request:/m.test(workflow) && !/^\s*paths(?:-ignore)?:/m.test(workflow), 'pull_request CI runs unconditionally')
  check(/^\s*push:/m.test(workflow) && /^\s*workflow_dispatch:/m.test(workflow), 'main pushes and manual runs are covered')
  for (const job of ['test', 'compat-node20', 'test-windows']) {
    check(new RegExp(`^  ${job}:\\s*$`, 'm').test(workflow), `CI job exists: ${job}`)
  }
  check(/node-version:\s*20\b/.test(workflow) && /node-version:\s*24\b/.test(workflow), 'CI covers Node 20 and Node 24')
  check(/runs-on:\s*windows-latest\b/.test(workflow), 'CI includes a Windows runner')
  check((workflow.match(/^\s*- run: npm run check\s*$/gm) ?? []).length === 3, 'all three CI jobs run the repository quality gate')
  check((workflow.match(/^\s*- run: npm test\s*$/gm) ?? []).length === 3, 'all three CI jobs run the full regression suite')

  console.log(`QUALITY_GATES_PASS checks=${checks}`)
} catch (error) {
  console.error(`QUALITY_GATES_FAIL: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
