import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { guessCari, movementPrefill } from './movement-prefill.ts'

const caris = [
  { id: 'c1', name: 'Codit Teknoloji Ticaret Ltd. Şti.' },
  { id: 'c2', name: 'Workinton Ofis Kafe Hizmetleri A.Ş.' },
  { id: 'c3', name: 'Ofis Market' },
]

describe('guessCari', () => {
  it('finds the cari a FAST line names, whatever the casing', () => {
    assert.equal(guessCari('Türkiye Garanti Bankası A.Ş./TR57…-CODİT TEKNOLOJİ TİCARET LİMİTED ŞİRKETİ/CD0202FAST işl', caris), 'c1')
    assert.equal(guessCari('Türkiye Vakıflar Bankası T.A.O./TR79…-Workinton Ofis Kafe Hizmetleri AS/ü14 kiraFAST işlemi', caris), 'c2')
  })
  it('no guess when no cari, or more than one, matches', () => {
    assert.equal(guessCari('EFT ABC LTD', caris), undefined)
    assert.equal(guessCari('Ofis Market Workinton Ofis', caris), undefined)
  })
})

describe('movementPrefill', () => {
  it('money out becomes a positive amount from the line’s bank account', () => {
    const p = movementPrefill({ id: 'm1', date: '2026-11-30', amount: -1795118, currency: 'TRY', bank_account: '102.01', description: 'X-Codit Teknoloji/FAST' }, caris)
    assert.deepEqual(p, { id: 'm1', date: '2026-11-30', amount: 1795118, currency: 'TRY', cash_account: '102.01', description: 'X-Codit Teknoloji/FAST', cari: 'c1' })
  })
})
