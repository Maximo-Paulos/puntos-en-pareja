import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, Pencil, Plus, Sparkles, Ticket, Waves, Play } from 'lucide-react'
import type { Activity, Coupon, Dashboard, Redemption } from './domain.ts'
import type { Backend, ResultPage } from './backend.ts'
import { registerOperation } from './operations.ts'
import { Empty, Heading, Movements, Notice, points, Section, statusLabel, TextButton, Waiting } from './ui.tsx'
import type { DialogSpec, Page } from './ui.tsx'

interface Props {
  data: Dashboard
  backend: Backend
  open: (spec: DialogSpec) => void
}

const ticketIcons = [Waves, Play, Sparkles, Ticket]

function badge(value: number) {
  return <span className="point-pill">{points.format(value)} pts</span>
}

function couponName(data: Dashboard, coupon: Coupon) {
  return coupon.fulfillerId === data.me.id ? 'Lo cumplís vos' : `Lo cumple ${data.partner?.name ?? 'tu pareja'}`
}

function editDialog(kind: 'coupon' | 'activity', data: Dashboard, backend: Backend, existing?: Activity) {
  const coupon = kind === 'coupon'
  const label = coupon ? 'cupón' : 'actividad'
  const spec: DialogSpec = {
    title: (existing ? 'Editar ' : 'Crear ') + label,
    submit: 'Guardar',
    content: <>
      <label>Nombre<input name="title" maxLength={80} defaultValue={existing?.title} required /></label>
      <label>Descripción <span className="optional">(opcional)</span>
        <textarea name="description" rows={2} maxLength={240} defaultValue={existing?.description} />
      </label>
      <label>{coupon ? 'Costo en puntos' : 'Valor en puntos'}
        <input type="number" name="points" min={1} max={1_000_000} step={1} inputMode="numeric" defaultValue={existing?.points} required />
      </label>
      {coupon && !existing && <label>Quién lo cumple
        <select name="fulfiller"><option value="me">Yo</option>{data.partner && <option value="partner">{data.partner.name}</option>}</select>
      </label>}
    </>,
    action: async form => {
      const payload = {
        title: String(form.get('title') ?? '').trim(),
        description: String(form.get('description') ?? '').trim(),
        points: Number(form.get('points')),
      }
      if (existing) await backend.editItem(kind, existing.id, existing.version, payload)
      else if (coupon) await backend.createCoupon(payload, form.get('fulfiller') === 'partner' ? 'partner' : 'me')
      else await backend.createActivity(payload)
      return coupon ? 'Cupón guardado.' : 'Actividad guardada.'
    },
  }
  return spec
}

function awardDialog(data: Dashboard, backend: Backend): DialogSpec {
  const partner = data.partner
  if (!partner) return { title: 'Sumar puntos', content: <Waiting /> }
  if (!data.activities.length) return { title: 'Sumar puntos', content: <Empty>Creá una actividad para empezar.</Empty> }
  return {
    title: `Sumarle puntos a ${partner.name}`,
    submit: 'Otorgar puntos',
    content: <>
      <label>Actividad
        <select name="activity" defaultValue="" required>
          <option value="" disabled>Elegí una actividad</option>
          {data.activities.map(activity => <option key={activity.id} value={activity.id}>
            {activity.title} · +{points.format(activity.points)} pts
          </option>)}
        </select>
      </label>
      <p className="muted">Los puntos se acreditan en el saldo de {partner.name}.</p>
    </>,
    action: async form => {
      const activity = data.activities.find(candidate => candidate.id === form.get('activity'))
      if (!activity) throw new Error('Elegí una actividad.')
      await registerOperation('award', data.me.id, activity, backend.award)
      return `+${points.format(activity.points)} puntos para ${partner.name}.`
    },
  }
}

function redeemDialog(data: Dashboard, coupon: Coupon, backend: Backend): DialogSpec {
  const eligible = coupon.fulfillerId !== data.me.id && coupon.points <= data.me.balance
  return {
    title: coupon.title,
    submit: eligible ? 'Confirmar canje' : undefined,
    content: <>
      {coupon.description && <p>{coupon.description}</p>}
      <p>{couponName(data, coupon)} · <strong>{points.format(coupon.points)} puntos</strong></p>
      {eligible && <p className="muted">Te quedan {points.format(data.me.balance - coupon.points)} puntos después del canje.</p>}
      {!eligible && <p className="muted">{coupon.fulfillerId === data.me.id ? 'Este cupón está disponible para tu pareja.' : 'Todavía no tenés puntos suficientes.'}</p>}
    </>,
    action: async () => {
      await registerOperation('redeem', data.me.id, coupon, backend.redeem)
      return 'Canje registrado.'
    },
  }
}

export function Home({ data, backend, open, go }: Props & { go: (page: Page) => void }) {
  const available = data.coupons.filter(coupon => coupon.fulfillerId !== data.me.id).slice(0, 3)
  return <>
    <Heading title="Entre dos">Pequeños gestos, grandes planes.</Heading>
    <div className="home-grid">
      <section className="balance" aria-label="Mis puntos">
        <h2>Mis puntos</h2>
        <p className="amount"><strong>{points.format(data.me.balance)}</strong> <span>puntos</span></p>
        <button className="button balance-action" type="button" onClick={() => open(awardDialog(data, backend))}>
          <Plus size={19} aria-hidden="true" /> Sumarle puntos a mi pareja
        </button>
      </section>
      <div className="home-coupons">
        <Section title="Tus cupones" action={<TextButton arrow onClick={() => go('cupones')}>Ver todos</TextButton>}>
          {available.length ? <ul className="list">
            {available.map((coupon, index) => {
              const Icon = ticketIcons[index % ticketIcons.length]
              return <li key={coupon.id}><button type="button" className="row preview" onClick={() => open(redeemDialog(data, coupon, backend))}>
                <span className="tile"><Icon size={22} aria-hidden="true" /></span>
                <span className="row-content"><strong>{coupon.title}</strong>{coupon.description && <small>{coupon.description}</small>}</span>
                {badge(coupon.points)}
              </button></li>
            })}
          </ul> : <Empty>{data.partner ? 'Todavía no hay cupones para canjear.' : 'Los cupones de tu pareja van a aparecer acá.'}</Empty>}
        </Section>
      </div>
      <div className="home-history">
        <Section title="Última actividad" action={data.recent.length > 1 && <TextButton arrow onClick={() => go('historial')}>Ver historial</TextButton>}>
          <Movements rows={data.recent.slice(0, 1)} data={data} />
        </Section>
      </div>
    </div>
  </>
}

function usePages<T>(load: (cursor?: string) => Promise<ResultPage<T>>, revision: number) {
  const [items, setItems] = useState<T[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    load().then(result => {
      if (!current) return
      setItems(result.items)
      setNext(result.next)
    }).catch(problem => {
      if (current) setError(problem.message)
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [load, revision, retryCount])

  async function more() {
    if (!next || loading) return
    setLoading(true)
    setError('')
    try {
      const result = await load(next)
      setItems(previous => [...previous, ...result.items])
      setNext(result.next)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Probá de nuevo.')
    } finally {
      setLoading(false)
    }
  }
  return { items, next, loading, error, more, retry: () => setRetryCount(count => count + 1) }
}

function PageControls<T>({ page }: { page: ReturnType<typeof usePages<T>> }) {
  return <>
    {page.error && <Notice message={page.error} />}
    {page.loading && <p role="status" className="muted">Cargando…</p>}
    {!page.loading && page.next && <TextButton onClick={() => void page.more()}>Ver más</TextButton>}
    {!page.loading && !page.next && page.error && <TextButton onClick={page.retry}>Volver a intentar</TextButton>}
  </>
}

function CatalogRow({ item, extra, edit, children }: {
  item: Activity; extra?: string; edit: () => void; children?: ReactNode
}) {
  return <li className="row catalog-row">
    <div className="row-content">
      <strong>{item.title}</strong>
      {item.description && <small>{item.description}</small>}
      {extra && <small>{extra}</small>}
      {children}
    </div>
    {badge(item.points)}
    <button type="button" className="icon-button" aria-label={`Editar ${item.title}`} onClick={edit}>
      <Pencil size={17} aria-hidden="true" />
    </button>
  </li>
}

function CreateButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="button primary create" onClick={onClick}>
    <Plus size={18} aria-hidden="true" /> {children}
  </button>
}

export function Activities({ data, backend, open }: Props) {
  return <>
    <Heading title="Actividades">Ustedes eligen cuánto vale cada gesto.</Heading>
    <Section title="Acuerdos" action={<CreateButton onClick={() => open(editDialog('activity', data, backend))}>Crear actividad</CreateButton>}>
      {data.activities.length ? <ul className="list">
        {data.activities.map(item => <CatalogRow key={item.id} item={item} edit={() => open(editDialog('activity', data, backend, item))} />)}
      </ul> : <Empty>Creá una actividad que quieras reconocer con puntos.</Empty>}
    </Section>
  </>
}

function RedemptionList({ items, data, backend, open, outgoing }: Props & { items: Redemption[]; outgoing: boolean }) {
  if (!items.length) return <Empty>{outgoing ? 'Todavía no canjeaste cupones.' : 'Tu pareja todavía no tiene canjes en esta lista.'}</Empty>
  return <ul className="list">
    {items.map(item => {
      const actionable = !outgoing && item.status !== 'fulfilled'
      const confirm = item.status === 'pending'
      const action = confirm ? 'Confirmar pedido' : 'Marcar cumplido'
      return <li key={item.id} className="row catalog-row">
        <div className="row-content">
          <strong>{item.title}</strong>
          {item.description && <small>{item.description}</small>}
          <small>{statusLabel[item.status]}</small>
          {actionable && <TextButton onClick={() => open({
            title: action,
            submit: action,
            content: <p>{item.title} · {points.format(item.points)} puntos</p>,
            action: async () => {
              await backend.changeRedemption(item.id, confirm ? 'confirm' : 'fulfill')
              return confirm ? 'Pedido confirmado.' : 'Cupón cumplido.'
            },
          })}>{action}</TextButton>}
        </div>
        {badge(item.points)}
      </li>
    })}
  </ul>
}

export function Coupons({ data, backend, open, revision }: Props & { revision: number }) {
  const [tab, setTab] = useState<'catalog' | 'redemptions'>('catalog')
  return <>
    <Heading title="Cupones">Pequeños premios que disfrutan juntos.</Heading>
    <div className="balance-note">Tenés <strong>{points.format(data.me.balance)} puntos</strong> disponibles.</div>
    <div className="segments" role="group" aria-label="Vista de cupones">
      <button type="button" aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}>Cuponera</button>
      <button type="button" aria-pressed={tab === 'redemptions'} onClick={() => setTab('redemptions')}>Mis canjes</button>
    </div>
    {tab === 'catalog' ? <Section title="Cupones acordados" action={<CreateButton onClick={() => open(editDialog('coupon', data, backend))}>Crear cupón</CreateButton>}>
      {data.coupons.length ? <ul className="list">
        {data.coupons.map(coupon => <CatalogRow key={coupon.id} item={coupon} extra={couponName(data, coupon)}
          edit={() => open(editDialog('coupon', data, backend, coupon))}>
          {coupon.fulfillerId !== data.me.id && <TextButton onClick={() => open(redeemDialog(data, coupon, backend))} arrow>
            {coupon.points <= data.me.balance ? 'Canjear' : 'Ver cupón'}
          </TextButton>}
        </CatalogRow>)}
      </ul> : <Empty>Creá un cupón con un plan o gesto para compartir.</Empty>}
    </Section> : <Redemptions backend={backend} data={data} open={open} revision={revision} />}
  </>
}

function Redemptions({ data, backend, open, revision }: Props & { revision: number }) {
  const page = usePages(backend.redemptions, revision)
  if ((page.loading || page.error) && page.items.length === 0) return <PageControls page={page} />
  return <>
    <Section title="Los que pediste">
      <RedemptionList backend={backend} data={data} open={open} items={page.items.filter(item => item.requesterId === data.me.id)} outgoing />
    </Section>
    <Section title="Los que te toca cumplir">
      <RedemptionList backend={backend} data={data} open={open} items={page.items.filter(item => item.fulfillerId === data.me.id)} outgoing={false} />
    </Section>
    <PageControls page={page} />
  </>
}

export function HistoryScreen({ data, backend, revision, editName, signOut }: { data: Dashboard; backend: Backend; revision: number; editName: () => void; signOut: () => void }) {
  const page = usePages(backend.history, revision)
  return <>
    <Heading title="Historial">Puntos, canjes y sus estados.</Heading>
    <Section title="Movimientos">
      {(!page.loading && !page.error || page.items.length > 0) && <Movements rows={page.items} data={data} />}
      <PageControls page={page} />
    </Section>
    <Section title="Tu cuenta">
      <div className="row account">
        <div className="row-content"><strong>{data.me.name}</strong>{data.partner && <small>En pareja con {data.partner.name}</small>}</div>
        <div className="account-actions"><TextButton onClick={editName}>Editar nombre</TextButton>
        <TextButton onClick={signOut}>Cerrar sesión <ChevronRight size={15} aria-hidden="true" /></TextButton></div>
      </div>
      {!data.partner && <Waiting />}
    </Section>
  </>
}
