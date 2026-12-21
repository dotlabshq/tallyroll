// Defter's own address: the module opens on Fişler.

import { redirect } from 'next/navigation'

export default function LedgerPage() {
  redirect('/ledger/entries')
}
