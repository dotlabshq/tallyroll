import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { tr } from './packs/tr.ts'

describe('tr.expenseKind', () => {
  it('by the ledger account first', () => {
    for (const [code, kind] of [
      ['360.01.01.001', 'tax'], ['360.01.03.015', 'tax'], ['361.01.01.001', 'tax'], ['391.01.01.020', 'tax'], ['191.01.020', 'tax'], ['193', 'tax'],
      ['335.01.001', 'people'], ['196.01.01.002', 'people'],
      ['320.01.001', 'suppliers'], ['329.01.02.006', 'suppliers'], ['159.01.01.004', 'suppliers'],
      ['309.01.01.001', 'other'], ['331.01', 'other'],
    ] as const) assert.equal(tr.expenseKind(code), kind, code)
  })

  it('the root wins over the name, except the employer\'s share on 361', () => {
    assert.equal(tr.expenseKind('360.01.01.001', 'ÜCRET GELİR VERGİSİ STOPAJI'), 'tax')
    assert.equal(tr.expenseKind('329.01.02.021', 'Hosting Dünyam Bilişim Tekn. Tic.Ltd.Şti'), 'suppliers')
    assert.equal(tr.expenseKind('361.01.01.003', 'SGK İŞVEREN HİSSESİ'), 'people')
    assert.equal(tr.expenseKind('361.01.01.001', 'SGK PRİM KESİNTİLERİ'), 'tax')
  })

  it('by keywords in the name for expense accounts (the real chart\'s names)', () => {
    for (const [code, name, kind] of [
      ['740.01.01.001', 'ÜCRET GİDERİ', 'people'],
      ['740.01.02.001', 'SİGORTA PRİM GİDERLERİ', 'people'],
      ['740.01.02.003', 'İŞSİZLİK SİGORTASI GİDERLERİ', 'people'],
      ['740.01.90.001', 'ELEMAN EĞİTİM GİDERLERİ', 'people'],
      ['740.02.07.005', 'BİLGİ İŞLEM/IP/SERVER HİZMET GiDERLERİ', 'infrastructure'],
      ['740.02.04.002', 'CEP TELEFONU GİDERLERİ', 'infrastructure'],
      ['770.02', 'Sunucu ve yazılım giderleri', 'infrastructure'],
      ['770.09', 'HOSTING', 'infrastructure'],
      ['770.04.02.010', 'BEYANNAME DAMGA VERGİSİ GİDERLERİ', 'tax'],
      ['689.01.01.003', 'ÖZEL İLETİŞİM VERGİSİNE İST. K.K.E.G', 'tax'],
      ['770.04.03.001', 'BÜRO-MAĞAZA KİRA GİDERLERİ', 'other'],
      ['770.02.07.002', 'MALİ MÜŞAVİRLİK GİDERİ', 'other'],
      ['780.01.01.003', 'POS KOMİSYON MASRAFLARI', 'other'],
      ['770.11', 'KART HARCAMALARI', 'other'],
    ] as const) assert.equal(tr.expenseKind(code, name), kind, `${code} ${name}`)
    assert.equal(tr.expenseKind('770.01'), 'other')
  })

  it('every kind is one of the pack\'s', () => {
    assert.deepEqual([...tr.expenseKinds], ['infrastructure', 'people', 'tax', 'suppliers', 'other'])
  })
})
