'use client'

// "Sizi bekleyen N soru": the things only the person can answer, at the top of the Asistan panel.
//
// A page feeds it: `<AssistantQueue items={…} />` anywhere in the page hands the items to the panel
// (lib/assistant/store.ts) and renders nothing where it stands; the panel shows them at its top
// while that page is mounted, and nothing at all when there are none. `inline` renders the list in
// place instead. Each item: a title, a one-line text and up to three answers, each a link (`href`),
// a server action (`action`, then the page is refreshed) or a sentence put to the Asistan (`say`).

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { sayInPanel, setQueue, type QueueAnswer, type QueueItem } from '@/lib/assistant/store'

export type { QueueItem, QueueAnswer }

export function AssistantQueue({ items, inline = false }: { items: QueueItem[]; inline?: boolean }) {
  const key = items.map((i) => `${i.id}:${i.answers.length}`).join('|')
  useEffect(() => {
    if (inline) return
    setQueue(items)
    return () => setQueue([])
    // The items are a page's props: when the page renders them again with other ids, the key changes.
  }, [key, inline])
  return inline ? <QueueView items={items} /> : null
}

/** The list itself, as the mock draws it: one line per question, opened in place with its answers. */
export function QueueView({ items }: { items: QueueItem[] }) {
  const router = useRouter()
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!items.length) return null

  const run = async (a: QueueAnswer) => {
    if (a.say) return sayInPanel(a.say)
    if (a.href) return router.push(a.href)
    if (!a.action) return
    setBusy(true)
    try {
      await a.action()
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="as-queue" aria-labelledby="as-queue-h">
      <h3 id="as-queue-h">
        <span className="as-qmark" aria-hidden="true">
          !
        </span>
        Sizi bekleyen {items.length} soru
      </h3>
      <ol>
        {items.map((it) => {
          const open = openId === it.id
          return (
            <li key={it.id}>
              <button type="button" className="as-pq" aria-expanded={open} onClick={() => setOpenId(open ? null : it.id)}>
                <span className="n">{it.title}</span>
                <span className="x">{open ? 'kapat' : 'cevapla ›'}</span>
              </button>
              {open && (
                <div className="as-q">
                  <p className="q">{it.text}</p>
                  <div className="as-opts">
                    {it.answers.slice(0, 3).map((a, i) => (
                      <button key={a.label} type="button" className={`as-opt${i === 0 ? ' primary' : ''}`} disabled={busy} onClick={() => void run(a)}>
                        {a.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
