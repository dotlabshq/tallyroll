// Rail icons, on the same 16px grid and stroke as @baseworks/ui's own (quillpath's pattern).

const props = {
  width: 18,
  height: 18,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

export const ICONS = {
  overview: (
    <svg {...props}>
      <path d="M2 11.5 5.5 8l2.5 2.5L14 4.5" />
      <path d="M10.5 4.5H14V8" />
    </svg>
  ),
  ledger: (
    <svg {...props}>
      <path d="M2.5 3.5c1.8-.8 3.7-.8 5.5.4 1.8-1.2 3.7-1.2 5.5-.4v9c-1.8-.8-3.7-.8-5.5.4-1.8-1.2-3.7-1.2-5.5-.4z" />
      <path d="M8 3.9v9" />
    </svg>
  ),
  customers: (
    <svg {...props}>
      <circle cx="6" cy="5.5" r="2.3" />
      <path d="M1.8 13.5c.5-2.4 2.2-3.8 4.2-3.8s3.7 1.4 4.2 3.8" />
      <path d="M10.6 3.6a2.1 2.1 0 0 1 0 3.9M11.8 9.9c1.3.5 2.2 1.7 2.5 3.6" />
    </svg>
  ),
  invoices: (
    <svg {...props}>
      <path d="M3.5 2h9v12l-1.5-1-1.5 1-1.5-1-1.5 1-1.5-1-1.5 1z" />
      <path d="M5.5 5.5h5M5.5 8h5M8.5 10.5h2" />
    </svg>
  ),
  payments: (
    <svg {...props}>
      <rect x="1.5" y="4" width="13" height="8.5" rx="1.2" />
      <path d="M1.5 7h13M4 10h2.5" />
    </svg>
  ),
  expenses: (
    <svg {...props}>
      <path d="M3.5 1.5h9v13l-2.25-1.5L8 14.5 5.75 13 3.5 14.5z" />
      <path d="M6 5h4M6 7.5h4M6 10h2.5" />
    </svg>
  ),
  products: (
    <svg {...props}>
      <path d="m8 1.8 5.5 3v6.4L8 14.2l-5.5-3V4.8z" />
      <path d="M2.5 4.8 8 7.8l5.5-3M8 7.8v6.4" />
    </svg>
  ),
  billing: (
    <svg {...props}>
      <path d="M13 8a5 5 0 1 1-1.5-3.6" />
      <path d="M13 2.5v2.5h-2.5" />
      <path d="M8 5.5v2.7l1.8 1.1" />
    </svg>
  ),
  connect: (
    <svg {...props}>
      <path d="M6.5 9.5 9.5 6.5" />
      <path d="M7 4.5 8.6 2.9a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.6 1.6a2.5 2.5 0 0 1-3.5-3.5L5.5 8" />
    </svg>
  ),
}
