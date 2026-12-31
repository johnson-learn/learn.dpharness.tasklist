// Unified local regression gate. Every tests/*.test.mjs must pass before shipping.
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const testsDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(testsDir, '..')
const files = readdirSync(testsDir).filter((name) => name.endsWith('.test.mjs')).sort()
if (!files.includes('state-machine-matrix.test.mjs')) {
  console.error('FAIL: the 537-scenario state-machine-matrix.test.mjs must be part of the regression gate')
  process.exit(1)
}

let failed = 0
for (const file of files) {
  const result = spawnSync(process.execPath, [path.join(testsDir, file)], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim().split(/\r?\n/).filter(Boolean)
  if (result.status === 0 && !result.error) {
    const matrix = output.find((line) => /^MATRIX scenarios=\d+ passed=\d+ failed=0$/.test(line))
    console.log(matrix ? `PASS ${file} :: ${matrix}` : `PASS ${file}`)
  } else {
    failed += 1
    console.log(`FAIL ${file} (exit=${result.status}, signal=${result.signal || 'none'})`)
    if (result.error) console.log(String(result.error))
    console.log(output.slice(-80).join('\n'))
  }
}
console.log(`SUMMARY files=${files.length} passed=${files.length - failed} failed=${failed}`)
process.exitCode = failed ? 1 : 0
