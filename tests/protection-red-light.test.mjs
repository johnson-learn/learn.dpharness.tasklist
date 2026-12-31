import assert from 'node:assert/strict'

// Temporary negative-control test for GitHub branch protection.
// This file lives only on the disposable probe branch and must never be merged.
assert.fail('INTENTIONAL RED-LIGHT PROBE: branch protection must block this PR')
