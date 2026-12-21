// Opening an organization's books: ledger-service's standard THP chart (country rules live there,
// `POST /accounts/standard`), then the few sub-accounts every tallyroll organization starts with.
// These are product defaults, not rules: separate TRY and USD cash and bank accounts (a USD
// account is denominated, so it takes only USD lines), and the two suspense accounts the agent's
// instructions name.

import type { ImportAccount } from '@baseworks/ledger'

export const TALLYROLL_SUB_ACCOUNTS: ImportAccount[] = [
  { code: '100.01', name: 'Kasa TL', currency: 'TRY' },
  { code: '100.02', name: 'Kasa USD', currency: 'USD' },
  { code: '102.01', name: 'Bankalar TL', currency: 'TRY' },
  { code: '102.02', name: 'Bankalar USD', currency: 'USD' },
  { code: '136.01', name: 'Diğer Çeşitli Alacaklar' },
  { code: '136.99', name: 'Mahiyeti Belirsiz Ödemeler (askı)' },
  { code: '336.01', name: 'Diğer Çeşitli Borçlar' },
  { code: '336.99', name: 'Mahiyeti Belirsiz Tahsilatlar (askı)' },
]
