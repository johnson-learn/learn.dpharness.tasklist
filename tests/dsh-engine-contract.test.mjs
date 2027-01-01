// Release contract: declare an explicit DSH compatibility range covering the
// runtimes the plugin is actually verified against, without over-promising
// future breaking minor lines. DSH evaluates engines.dsh with
// semver.satisfies(runtimeVersion, range, { includePrerelease: true }).
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const expectedRange = '^0.3.0-rc.1 || ^0.4.0-rc.2'

// Small comparator just for the two caret alternatives this package declares.
// DSH itself uses semver with includePrerelease: true; this guard prevents an
// accidental switch to a lower bound that would reject a supported prerelease.
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(text)
  assert.ok(match, `invalid test version ${text}`)
  return { core: match.slice(1, 4).map(Number), pre: match[4] ?? null }
}
function compare(a, b) {
  for (let i = 0; i < 3; i += 1) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i]
  if (a.pre === null || b.pre === null) return a.pre === b.pre ? 0 : a.pre === null ? 1 : -1
  const av = a.pre.split('.')
  const bv = b.pre.split('.')
  for (let i = 0; i < Math.max(av.length, bv.length); i += 1) {
    if (av[i] === undefined || bv[i] === undefined) return av[i] === bv[i] ? 0 : av[i] === undefined ? -1 : 1
    if (av[i] === bv[i]) continue
    if (/^\d+$/.test(av[i]) && /^\d+$/.test(bv[i])) return Number(av[i]) - Number(bv[i])
    if (/^\d+$/.test(av[i])) return -1
    if (/^\d+$/.test(bv[i])) return 1
    return av[i] < bv[i] ? -1 : 1
  }
  return 0
}
function satisfiesCaret(version, range) {
  return range.split('||').some((part) => {
    const match = /^\^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(part.trim())
    assert.ok(match, `unsupported test comparator ${range}`)
    const base = parseVersion(match[1])
    const upper = base.core[0] === 0 ? { core: [base.core[0], base.core[1] + 1, 0], pre: '0' } : { core: [base.core[0] + 1, 0, 0], pre: '0' }
    return compare(version, base) >= 0 && compare(version, upper) < 0
  })
}

try {
  assert.equal(pkg.name, 'dsh-task-window-popup')
  assert.equal(pkg.engines?.node, '>=20')
  assert.equal(pkg.engines?.dsh, expectedRange, 'engines.dsh must pin the reviewed compatibility matrix')
  assert.equal(pkg.peerDependencies, undefined, 'engines.dsh is the single DSH compatibility source')
  assert.equal(pkg.dependencies, undefined, 'runtime dependencies must stay absent')
  const matrix = new Map([
    ['0.3.0-rc.4', true],
    ['0.3.0', true],
    ['0.4.0-rc.2', true],
    ['0.4.0-rc.3', true],
    ['0.4.0', true],
    ['0.4.1', true],
    ['0.5.0-rc.1', false],
    ['0.5.0', false],
  ])
  for (const [version, supported] of matrix) {
    assert.equal(satisfiesCaret(parseVersion(version), expectedRange), supported, `${version} compatibility expectation changed`)
  }
  console.log('PASS | engines.dsh explicitly covers verified DSH 0.3.0-rc.4 and 0.4.0-rc.2 and caps untested 0.5 line')
  console.log('DSH ENGINE CONTRACT REGRESSION SUITE PASSED')
} catch (error) {
  console.error('FAIL | DSH compatibility contract')
  console.error(error)
  process.exitCode = 1
}
