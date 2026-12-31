import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const loaderId = source.match(/window\.__ModuleLoader__\.load\(\{\s*id:\s*'([^']+)'/)?.[1]
const pluginName = source.match(/return \{\s*name:\s*'([^']+)',\s*inject:\s*\['slots', 'locale'\],\s*apply,\s*\}/)?.[1]

assert.equal(loaderId, pkg.name, 'ModuleLoader bundle id must equal package.json name')
assert.equal(pluginName, pkg.name, 'Exported client plugin name must equal package.json name')
console.log('CLIENT BUNDLE IDENTITY PASSED', pkg.name, pkg.version)
