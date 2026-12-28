import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Check, ChevronRight, CircleHelp, ClipboardList, History, House, Ticket, X } from 'lucide-react'
import type { Dashboard, Movement, RedemptionStatus } from './domain.ts'

export type Page = 'inicio' | 'cupones' | 'actividades' | 'historial'

const navigation = [
  ['inicio', 'Inicio', House],
  ['cupones', 'Cupones', Ticket],
  ['actividades', 'Actividades', ClipboardList],
  ['historial', 'Historial', History],
] as const

export const points = new Intl.NumberFormat('es-AR')
const date = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' })
export const statusLabel: Record<RedemptionStatus, string> = {
  pending: 'Pendiente de confirmar',
  confirmed: 'Confirmado',
  fulfilled: 'Cumplido',
}

export function Navigation({ page, go }: { page: Page; go: (page: Page) => void }) {
  return <nav className="nav" aria-label="Navegación principal">
    <div className="nav-inner">
      {navigation.map(([id, label, Icon]) => <button key={id} type="button" className="nav-item"
        aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
        <Icon size={19} aria-hidden="true" /><span>{label}</span>
      </button>)}
    </div>
  </nav>
}

export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="heading"><h1>{title}</h1>{children && <p>{children}</p>}</header>
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="section">
    <div className="section-head"><h2>{title}</h2>{action}</div>
    {children}
  </section>
}

export function TextButton({ children, onClick, arrow = false }: { children: ReactNode; onClick: () => void; arrow?: boolean }) {
  return <button className="text-button" type="button" onClick={onClick}>
    {children}{arrow && <ChevronRight size={15} aria-hidden="true" />}
  </button>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>
}

export function Notice({ message }: { message: string }) {
  return <p className="notice" role="alert">{message}</p>
}

export function Movements({ rows, data }: { rows: Movement[]; data: Dashboard }) {
  if (!rows.length) return <Empty>Todavía no hay movimientos.</Empty>
  return <ul className="list">
    {rows.map(row => {
      const own = row.accountId === data.me.id
      const actor = row.actorId === data.me.id ? 'Vos' : data.partner?.name
      const info = row.delta > 0
        ? own ? `${actor} te sumó puntos` : `Le sumaste puntos a ${data.partner?.name}`
        : [own ? 'Tu canje' : `Canje de ${actor}`, row.status && statusLabel[row.status]].filter(Boolean).join(' · ')
      return <li className="row movement" key={row.id}>
        <div className="row-content"><strong>{row.title}</strong><small>{date.format(new Date(row.createdAt))} · {info}</small></div>
        <strong className="signed">{row.delta > 0 ? '+' : '−'}{points.format(Math.abs(row.delta))}</strong>
      </li>
    })}
  </ul>
}

export interface DialogSpec {
  title: string
  submit?: string
  content: ReactNode
  action?: (data: FormData) => Promise<string>
}

export function Dialog({ spec, onClose, onSuccess }: {
  spec: DialogSpec; onClose: () => void; onSuccess: (message: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const node = ref.current
    if (node && !node.open) node.showModal()
    return () => { if (node?.open) node.close() }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current || !spec.action) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      onSuccess(await spec.action(new FormData(event.currentTarget)))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Probá de nuevo.')
    } finally {
      setBusy(false)
      busyRef.current = false
    }
  }

  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={event => {
    event.preventDefault()
    if (!busyRef.current) onClose()
  }}>
    <div className="dialog-head">
      <h2 id="dialog-title">{spec.title}</h2>
      <button type="button" className="icon-button" aria-label="Cerrar" disabled={busy} onClick={onClose}><X aria-hidden="true" size={22} /></button>
    </div>
    <form onSubmit={submit}>
      <fieldset disabled={busy}>{spec.content}</fieldset>
      {error && <Notice message={error} />}
      {spec.submit && <button className="button primary full" disabled={busy} type="submit">{busy ? 'Guardando…' : spec.submit}</button>}
    </form>
  </dialog>
}

export function Feedback({ message }: { message: string }) {
  return <div className={message ? 'feedback visible' : 'feedback'} role="status">
    {message && <><Check size={18} aria-hidden="true" />{message}</>}
  </div>
}

export function Waiting() {
  return <p className="empty waiting"><CircleHelp size={19} aria-hidden="true" /> Compartí la invitación de alta para sumar a tu pareja.</p>
}
