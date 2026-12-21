import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { childrenOf, codeProblem, nextChildCode } from './chart-edit.ts'

const chart = ['102', '102.01', '102.02', '120', '120.01', '120.01.01', '120.01.01.001', '120.01.01.007', '120.01.01.007.01', '329'].map((code) => ({ code }))

describe('chart editing', () => {
  it('finds direct children only', () => {
    assert.deepEqual(childrenOf(chart, '120.01.01'), ['120.01.01.001', '120.01.01.007'])
  })
  it('suggests one past the highest sibling, padded like it', () => {
    assert.equal(nextChildCode(chart, '102'), '102.03')
    assert.equal(nextChildCode(chart, '120.01.01'), '120.01.01.008')
  })
  it('passes over the catch-all at the end of a group (136.99): 136.02, not 136.100', () => {
    const c = ['136', '136.01', '136.99'].map((code) => ({ code }))
    assert.equal(nextChildCode(c, '136'), '136.02')
    const full = ['336', ...Array.from({ length: 98 }, (_, i) => `336.${String(i + 1).padStart(2, '0')}`), '336.99'].map((code) => ({ code }))
    assert.equal(nextChildCode(full, '336'), '336.100', 'a full group grows a digit')
  })
  it('starts a group with two digits, deeper levels with three', () => {
    assert.equal(nextChildCode(chart, '329'), '329.01')
    assert.equal(nextChildCode(chart, '102.01'), '102.01.001')
  })
  it('counts a segment as taken when only deeper codes use it', () => {
    const imported = [{ code: '102' }, { code: '102.01.01.001' }]
    assert.equal(nextChildCode(imported, '102'), '102.02')
    assert.equal(codeProblem(imported, '102', '102.01'), 'exists')
  })
  it('refuses a bad, foreign or taken code', () => {
    assert.equal(codeProblem(chart, '102', '102.03'), null)
    assert.equal(codeProblem(chart, '102', '102.01'), 'exists')
    assert.equal(codeProblem(chart, '102', '120.05'), 'not_under_parent')
    assert.equal(codeProblem(chart, '102', '102.a'), 'bad_code')
    assert.equal(codeProblem(chart, '999', '999.01'), 'no_parent')
  })
})
