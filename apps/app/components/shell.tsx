'use client'

// The app's frame (@baseworks/ui), laid out as quillpath's: the organization switcher at the top
// of the rail, tallyroll's screens and the shared services' screens as modules, the account menu
// at the bottom of the rail, the theme toggle alone in the top bar. Pages are server components;
// this only navigates. Members, organization settings and the person's account are the realm's
// own pages (org-service, iam-service) on the same origin: the menu links out with returnTo.
// With the organization's books not open (decision 18) Defter and Giderler are not in the rail and
// Cariler has no "Hesap planından aç"; their addresses still answer, with a short notice.
// The green shell (green-shell.tsx) replaced this frame in the layout; it reuses the exported
// modules, `modulesFor`, `current`, ROLE, `initial` and `q` from here.

import type { ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Frame,
  MenuHead,
  MenuItem,
  MenuSeparator,
  Popover,
  RailTip,
  ThemeToggle,
  resolvedTheme,
  type Module,
} from '@baseworks/ui'
import { ICONS } from './icons'

export const MODULES: Module[] = [
  { key: 'overview', href: '/', title: 'Özet', desc: 'Para şeridi ve size kalanlar', items: [] },
  // Everything ledger-service keeps: entries, the chart, the reports, the periods.
  {
    key: 'ledger',
    href: '/ledger',
    title: 'Defter',
    desc: 'Fişler, hesap planı, raporlar, dönemler',
    service: 'ledger',
    items: [
      { label: 'Fişler', href: '/ledger/entries' },
      { label: 'İşaretli fişler', href: '/ledger/entries?flagged=1' },
      { label: 'Hesap planı', href: '/ledger/accounts' },
      { label: 'Yevmiye', href: '/ledger/reports' },
      { label: 'Bilanço', href: '/ledger/reports?r=bs' },
      { label: 'Gelir tablosu', href: '/ledger/reports?r=is' },
      { label: 'KDV', href: '/ledger/reports?r=vat' },
      { label: 'Dönemler', href: '/ledger/periods' },
      { label: 'Kurlar', href: '/ledger/rates' },
      { label: 'İçe aktar', href: '/ledger/import' },
    ],
  },
  // The shared services (customers, invoice, pay, catalog, billing): their records, tallyroll's view.
  {
    key: 'customers',
    href: '/customers',
    title: 'Cariler',
    desc: 'Müşteriler ve tedarikçiler',
    service: 'customers',
    items: [
      { label: 'Tümü', href: '/customers' },
      { label: 'Müşteriler', href: '/customers?role=customer' },
      { label: 'Tedarikçiler', href: '/customers?role=supplier' },
      { label: 'Hesap planından aç', href: '/customers/from-chart' },
    ],
  },
  {
    key: 'invoices',
    href: '/invoices',
    title: 'Faturalar',
    desc: 'Taslak, kesilmiş, ödenmiş',
    service: 'invoice',
    items: [
      { label: 'Tümü', href: '/invoices' },
      { label: 'Taslaklar', href: '/invoices?status=draft' },
      { label: 'Kesilmiş', href: '/invoices?status=finalized' },
      { label: 'Ödenmiş', href: '/invoices?status=paid' },
      { label: 'Fatura serisi', href: '/invoices/numbering' },
    ],
  },
  { key: 'payments', href: '/payments', title: 'Tahsilatlar', desc: 'Alınan ödemeler', service: 'pay', items: [] },
  // Giderler has no service of its own yet (decision 17): an expense is an entry in the books.
  { key: 'expenses', href: '/expenses', title: 'Giderler', desc: 'Gelen faturalar, ödemeler', service: 'ledger', items: [] },
  { key: 'products', href: '/products', title: 'Ürün ve hizmetler', desc: 'Katalog, liste fiyatları', service: 'catalog', items: [] },
  {
    key: 'billing',
    href: '/billing',
    title: 'Abonelikler',
    desc: 'Planlar ve abonelikler',
    service: 'billing',
    items: [
      { label: 'Abonelikler', href: '/billing' },
      { label: 'Planlar', href: '/billing?v=plans' },
    ],
  },
  { key: 'connect', href: '/connect', title: 'Ajan bağla', desc: 'MCP ile Claude', items: [] },
]

export interface ShellOrg {
  id: string
  slug: string
  name: string
  role: string
}

/** The modules for an organization that does or does not keep books. */
export function modulesFor(books: boolean): Module[] {
  if (books) return MODULES
  return MODULES.filter((m) => m.key !== 'ledger' && m.key !== 'expenses').map((m) =>
    m.key === 'customers' ? { ...m, items: m.items.filter((it) => it.href !== '/customers/from-chart') } : m,
  )
}

export interface ShellProps {
  org: ShellOrg
  /** Whether the organization's books are open (its chart of accounts is loaded). */
  books: boolean
  orgs: ShellOrg[]
  person: { name: string; email: string }
  children: ReactNode
}

export const ROLE: Record<string, string> = { owner: 'Sahip', admin: 'Yönetici', member: 'Üye', viewer: 'İzleyici' }
export const initial = (s: string | undefined) => (s?.trim()[0] ?? '?').toLocaleUpperCase('tr-TR')
const go = (href: string) => window.location.assign(href)
/** A realm page's returnTo and look: back to where the person was, in the same theme. */
/**
 * The sub-item the person is on. Frame marks an item active only when the path equals its href,
 * query and all, so Bilanço (/ledger/reports?r=bs) never lit up. Here an item matches when its path
 * is the page's and each of its query params is in the URL; the one with the most params wins
 * (İşaretli fişler over Fişler), extra params (?saved=, ?edit=) do not matter.
 */
export function current(modules: Module[], pathname: string, search: URLSearchParams): string {
  let best: string | null = null
  let score = -1
  for (const m of modules)
    for (const it of m.items) {
      if (!it.href) continue
      const u = new URL(it.href, 'http://x')
      if (u.pathname !== pathname) continue
      const ps = [...u.searchParams]
      if (!ps.every(([k, v]) => search.get(k) === v)) continue
      if (ps.length > score) {
        best = it.href
        score = ps.length
      }
    }
  return best ?? pathname
}

export const q = (returnTo: string) => `returnTo=${encodeURIComponent(returnTo)}&lang=tr&theme=${resolvedTheme()}`

export function Shell({ org, orgs, books, person, children }: ShellProps) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const here = `/app${pathname === '/' ? '' : pathname}`
  const modules = modulesFor(books)
  return (
    <Frame
      modules={modules}
      pathname={current(modules, pathname, search)}
      onNavigate={(href) => router.push(href)}
      icons={ICONS}
      railTop={<OrgSwitcher org={org} orgs={orgs} />}
      railBottom={<AccountMenu org={org} person={person} here={here} />}
      topbarRight={<ThemeToggle prefix="gb" />}
      footer={
        <>
          <b>{org.name}</b>
          <small>{ROLE[org.role] ?? org.role}</small>
        </>
      }
    >
      {children}
    </Frame>
  )
}

function OrgSwitcher({ org, orgs }: { org: ShellOrg; orgs: ShellOrg[] }) {
  return (
    <Popover
      align="rail"
      label="Organizasyon"
      trigger={({ toggle }) => (
        <button type="button" className="org-rail-btn" onClick={toggle} aria-label="Organizasyon">
          {initial(org.name)}
          <span className="org-rail-caret">▾</span>
          <RailTip title={org.name} desc="Organizasyon değiştir" />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuHead>Organizasyonlar</MenuHead>
          {orgs.map((o) => (
            <MenuItem
              key={o.id}
              selected={o.id === org.id}
              onClick={() => {
                close()
                if (o.id !== org.id) go(`/app/workspace?org=${encodeURIComponent(o.id)}`)
              }}
            >
              <span className="org-mark sm">{initial(o.name)}</span>
              <span className="gb-menu-text">
                {o.name}
                <small>{ROLE[o.role] ?? o.role}</small>
              </span>
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              close()
              go(`/org/new?${q('/app/workspace')}`)
            }}
          >
            <span className="org-mark sm plus">+</span> Yeni organizasyon <span className="gb-menu-out">↗</span>
          </MenuItem>
        </>
      )}
    </Popover>
  )
}

function AccountMenu({ org, person, here }: { org: ShellOrg; person: ShellProps['person']; here: string }) {
  const router = useRouter()
  const orgPage = (page: string) => go(`/org/${encodeURIComponent(org.slug)}/${page}?${q(here)}`)
  const accountPage = (page: string) => go(`/account${page ? `/${page}` : ''}?${q(here)}`)
  return (
    <Popover
      align="rail"
      menuStyle={{ top: 'auto', bottom: 0 }}
      label="Hesap"
      trigger={({ toggle }) => (
        <button type="button" className="gb-user-btn" onClick={toggle} aria-label="Hesap">
          {initial(person.name || person.email)}
          <RailTip title={person.name || person.email} desc="Hesap ve organizasyon" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="gb-menu-who">
            <b>{person.name || person.email}</b>
            <small>
              {ROLE[org.role] ?? org.role} · {org.name}
            </small>
          </div>
          <MenuHead>Siz</MenuHead>
          <MenuItem onClick={() => accountPage('')}>
            Profil <span className="gb-menu-out">↗</span>
          </MenuItem>
          <MenuItem onClick={() => accountPage('tokens')}>
            Erişim anahtarları <span className="gb-menu-out">↗</span>
          </MenuItem>
          <MenuSeparator />
          <MenuHead>Organizasyon</MenuHead>
          <MenuItem onClick={() => orgPage('members')}>
            Üyeler <span className="gb-menu-out">↗</span>
          </MenuItem>
          <MenuItem onClick={() => orgPage('settings')}>
            Organizasyon ayarları <span className="gb-menu-out">↗</span>
          </MenuItem>
          <MenuItem
            onClick={() => {
              close()
              router.push('/connect')
            }}
          >
            Ajan bağla
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              close()
              go(`/auth/logout?returnTo=${encodeURIComponent('/')}`)
            }}
          >
            Çıkış
          </MenuItem>
        </>
      )}
    </Popover>
  )
}
