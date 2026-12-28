import { useCallback, useEffect, useRef, useState } from 'react'
import { Ticket } from 'lucide-react'
import type { Backend, Session } from './backend.ts'
import { BackendError } from './backend.ts'
import type { Dashboard } from './domain.ts'
import { Activities, Coupons, HistoryScreen, Home } from './screens.tsx'
import { Dialog, Feedback, Heading, Navigation, Notice, TextButton } from './ui.tsx'
import type { DialogSpec, Page } from './ui.tsx'

function readPage(): Page {
  const page = location.hash.slice(1)
  if (page === 'cupones' || page === 'actividades' || page === 'historial') return page
  return 'inicio'
}

function SignIn({ backend }: { backend: Backend }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function signIn() {
    setBusy(true)
    setError('')
    try { await backend.signIn() } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Probá de nuevo.')
    } finally { setBusy(false) }
  }

  return <main className="entry">
    <div className="entry-mark"><Ticket size={26} aria-hidden="true" /></div>
    <Heading title="Entre dos">Pequeños gestos, grandes planes.</Heading>
    <section className="entry-card">
      <h2>Iniciar sesión</h2>
      <p className="muted">Usá la cuenta de Google habilitada para tu pareja.</p>
      {error && <Notice message={error} />}
      <button type="button" className="button primary full" disabled={busy} onClick={() => void signIn()}>
        {busy ? 'Un momento…' : 'Continuar con Google'}
      </button>
    </section>
  </main>
}

export function App({ backend }: { backend: Backend }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [data, setData] = useState<Dashboard | null>(null)
  const [page, setPage] = useState<Page>(readPage)
  const [modal, setModal] = useState<DialogSpec | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [access, setAccess] = useState<'denied' | 'needs-profile' | null>(null)
  const [revision, setRevision] = useState(0)
  const loadRequest = useRef(0)

  useEffect(() => backend.watchSession(next => {
    loadRequest.current++
    setData(null)
    setModal(null)
    setMessage('')
    setError('')
    setAccess(null)
    setSession(next)
  }, problem => { setError(problem.message); setSession(null) }), [backend])

  const refresh = useCallback(async () => {
    if (!session) return
    const request = ++loadRequest.current
    try {
      const loaded = await backend.dashboard()
      if (request !== loadRequest.current) return
      setData(loaded)
      setAccess(null)
      setError('')
    } catch (problem) {
      if (request !== loadRequest.current) return
      if (problem instanceof BackendError && (problem.code === 'denied' || problem.code === 'needs-profile')) {
        setData(null)
        setAccess(problem.code)
        return
      }
      setError(problem instanceof Error ? problem.message : 'No se pudo cargar Entre dos.')
    }
  }, [session, backend])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    const restore = () => { if (document.visibilityState === 'visible') void refresh() }
    const syncPage = () => { setPage(readPage()); window.scrollTo(0, 0) }
    document.addEventListener('visibilitychange', restore)
    window.addEventListener('online', restore)
    window.addEventListener('hashchange', syncPage)
    return () => {
      document.removeEventListener('visibilitychange', restore)
      window.removeEventListener('online', restore)
      window.removeEventListener('hashchange', syncPage)
    }
  }, [refresh])

  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => setMessage(''), 3300)
    return () => clearTimeout(timeout)
  }, [message])

  function go(next: Page) {
    if (next === page) return
    location.hash = next === 'inicio' ? '#inicio' : '#' + next
    setPage(next)
    window.scrollTo(0, 0)
  }

  async function endSession() {
    try { await backend.signOut() } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'No se pudo cerrar la sesión.')
    }
  }

  function openProfile(name: string) {
    setModal({
      title: 'Tu nombre',
      submit: 'Guardar nombre',
      content: <label>Nombre visible<input name="name" autoComplete="name" maxLength={60} defaultValue={name} required /></label>,
      action: async form => {
        await backend.saveName(String(form.get('name') ?? ''))
        return 'Nombre guardado.'
      },
    })
  }

  function success(feedback: string) {
    setModal(null)
    setMessage(feedback)
    setRevision(previous => previous + 1)
    void refresh()
  }

  if (session === null) return <>
    {error && <div className="shell"><Notice message={error} /></div>}
    <SignIn backend={backend} />
  </>
  if (!data) return <main className="entry">
    <Heading title="Entre dos" />
    {access ? <section className="entry-card">
      <h2>{access === 'needs-profile' ? 'Completá tu perfil' : 'Acceso por invitación'}</h2>
      <p>{access === 'needs-profile' ? 'Elegí cómo te va a ver tu pareja.' : 'Esta cuenta aún no está habilitada. Pedí que la agreguen a tu pareja.'}</p>
      {access === 'needs-profile'
        ? <button className="button primary full" type="button" onClick={() => openProfile(session?.name ?? '')}>Elegir mi nombre</button>
        : <TextButton onClick={() => void refresh()}>Volver a comprobar</TextButton>}
      <TextButton onClick={() => void endSession()}>Cerrar sesión</TextButton>
    </section> : !error && <p role="status">Cargando…</p>}
    {error && <><Notice message={error} /><TextButton onClick={() => void refresh()}>Volver a intentar</TextButton></>}
    {modal && <Dialog spec={modal} onClose={() => setModal(null)} onSuccess={success} />}
  </main>

  const screenProps = { data, backend, open: setModal }
  return <>
    <main className="shell" id="contenido">
      {error && <Notice message={error} />}
      {page === 'inicio' && <Home {...screenProps} go={go} />}
      {page === 'cupones' && <Coupons {...screenProps} revision={revision} />}
      {page === 'actividades' && <Activities {...screenProps} />}
      {page === 'historial' && <HistoryScreen data={data} backend={backend} revision={revision} editName={() => openProfile(data.me.name)} signOut={() => setModal({
        title: 'Cerrar sesión',
        submit: 'Cerrar sesión',
        content: <p>Vas a volver al inicio de sesión.</p>,
        action: async () => { await backend.signOut(); return '' },
      })} />}
    </main>
    <Navigation page={page} go={go} />
    <Feedback message={message} />
    {modal && <Dialog spec={modal} onClose={() => setModal(null)} onSuccess={success} />}
  </>
}
