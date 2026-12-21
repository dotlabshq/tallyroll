import assert from 'node:assert/strict'
import { it } from 'node:test'
import { apiMount } from './api-mount.ts'

it('adds /api to a bare address and leaves a given mount alone', () => {
  assert.equal(apiMount('http://ledger.service:3000'), 'http://ledger.service:3000/api')
  assert.equal(apiMount('http://ledger.service:3000/'), 'http://ledger.service:3000/api')
  assert.equal(apiMount('http://127.0.0.1:3914/api'), 'http://127.0.0.1:3914/api')
  assert.equal(apiMount('https://gw.example/v1/ledger'), 'https://gw.example/v1/ledger')
})
