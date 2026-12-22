// @tallyroll/flows: how a sale, a payment, an expense or a supplier payment becomes records in the
// shared services plus a balanced journal entry. Pure planners behind a country pack; thin runners
// over the service clients.

export { packFor, type RulePack, type ExpenseKind } from './pack.ts'
export { tr } from './packs/tr.ts'

export { parseTcmb, tcmbRate, tcmbUrl, RateError, type TcmbRate, type TcmbBulletin, type RateAnswer, type RateProblem } from './rates.ts'
export { RATE_PATTERN, isRate, parseRate, convert, convertBack, rateOf, lineAmount, quantityString, vatSplit, fitFunctional, isMinor, type VatSplit } from './money.ts'

export {
  nextSubAccount, under, findAccount, firstPostableUnder, compareCodes,
  accountsOf, customerAccount, withCustomerAccounts,
  booksOf, isSubscriptionProduct, withProductBooks, type ProductBooks, type ProductBooksInput,
  expenseDefaultsOf, withExpenseDefaults,
  isDate, epochOf, dateIn, invoiceNo,
} from './chart.ts'

export {
  planSale, planInvoiceEntry, saleEntryId,
  type SaleInput, type SaleLine, type ProductSaleLine, type FreeSaleLine,
  type InvoiceEntryInput, type InvoiceOverrides, type InvoiceLineOverride,
} from './sale.ts'

export { readBillingLine, type BillingLine } from './billing-lines.ts'

export { planPayment, paymentEntryId, type PaymentInput, type BookedValue } from './payment.ts'

export { planExpense, expenseEntryId, type ExpenseInput, type ExpenseLine } from './expense.ts'

export { planSupplierPayment, supplierPaymentEntryId, type SupplierPaymentInput } from './supplier-payment.ts'

export {
  LedgerRefused, booksOpen, recordSale, recordPayment, postInvoice, unpostedInvoices, bookedValue, invoicePaymentReference,
  prepareSale, preparePayment, prepareExpense, recordExpense, prepareSupplierPayment, recordSupplierPayment,
  type FlowClients, type SupplierPaymentClients, type LedgerPort, type LedgerBalancePort, type CustomersPort, type CatalogPort, type InvoicePort, type PayPort, type PaymentLike,
  type RecordSaleInput, type RecordSaleLine, type SaleResult, type PreparedSale,
  type RecordPaymentInput, type PreparePaymentInput, type PreparedPayment, type PaymentResult, type PostInvoiceResult, type UnpostedInvoice,
  type RecordExpenseInput, type PreparedExpense, type ExpenseResult,
  type RecordSupplierPaymentInput, type PrepareSupplierPaymentInput, type PreparedSupplierPayment, type SupplierPaymentResult,
  voidSale, type VoidSaleInput, type VoidSaleResult,
} from './run.ts'

export {
  hasBlocking,
  type Problem, type ProblemCode, type ChartAccount, type CustomerLike, type ProductLike, type InvoiceLike, type InvoiceLineLike,
  type AccountToOpen, type PlannedInvoiceLine, type SalePlan, type Allocation, type PaymentPlan, type InvoiceEntryPlan,
  type ExpenseDefaults, type ExpensePlan, type SupplierPaymentPlan,
  type PostEntryInput, type JournalLine,
} from './types.ts'

export {
  buildSheet, filterSheet, buildGrid, agree, monthOf, dayOf, trailsOfDay, questionsOfDay, cariOf,
  type SheetInput, type SheetEntry, type SheetMovement, type SheetPayment, type SheetInvoicePayment, type SheetPeriod,
  type Sheet, type SheetFilter, type Trail, type TrailKind, type Station, type StationCode, type Holder, type Question,
  type Money, type Day, type DayState, type Month, type MonthState, type MonthFigures, type CariStanding,
  type Grid, type GridCell, type GridRowKey, type CashFact, type VatFact, type BalanceRow,
} from './sheet/index.ts'
