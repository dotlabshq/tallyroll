// @tallyroll/flows/testing: the in-memory services the package's own tests run the runners against,
// and `assertPostable`, which checks an entry the way ledger-service does. For other packages'
// tests (apps/api's tools); never imported by the package itself.

export { fakes, NotFound, type Fakes, type Write } from './__fixtures__/fakes.ts'
export { assertPostable, sideOf, codes, chart, abc, xyz, newco, products, landlord, hetzner, namesilo, suppliers } from './__fixtures__/books.ts'
