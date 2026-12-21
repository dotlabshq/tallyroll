// Compile-time only: the services' real clients fit the runners' ports, so an app hands them in as
// they are. `pnpm typecheck` fails here when a client release changes a method the runners use.

import type { CatalogClient } from '@baseworks/catalog'
import type { CustomersClient } from '@baseworks/customers'
import type { InvoiceClient } from '@baseworks/invoice'
import type { LedgerClient } from '@baseworks/ledger/client'
import type { PayClient } from '@baseworks/pay'
import type { CatalogPort, CustomersPort, FlowClients, InvoicePort, LedgerBalancePort, LedgerPort, PayPort, SupplierPaymentClients } from './run.ts'

type Fits<T, Port> = T extends Port ? true : false
type Assert<T extends true> = T

export type PortsFit = [
  Assert<Fits<LedgerClient, LedgerPort>>,
  Assert<Fits<LedgerClient, LedgerBalancePort>>,
  Assert<Fits<CustomersClient, CustomersPort>>,
  Assert<Fits<CatalogClient, CatalogPort>>,
  Assert<Fits<InvoiceClient, InvoicePort>>,
  Assert<Fits<PayClient, PayPort>>,
  Assert<Fits<{ ledger: LedgerClient; customers: CustomersClient; catalog: CatalogClient; invoice: InvoiceClient; pay: PayClient }, FlowClients>>,
  Assert<Fits<{ ledger: LedgerClient; customers: CustomersClient; catalog: CatalogClient; invoice: InvoiceClient; pay: PayClient }, SupplierPaymentClients>>,
]
