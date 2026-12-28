import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Link2, Share, Ticket } from 'lucide-react'
import type { Backend, Pairing, Session } from './backend.ts'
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
      <p className="muted">Ingresá con Google para vincularte con tu pareja.</p>
      {error && <Notice message={error} />}
      <button type="button" className="button primary full" disabled={busy} onClick={() => void signIn()}>
        {busy ? 'Un momento…' : 'Continuar con Google'}
      </button>
    </section>
  </main>
}

function PairingScreen({ pairing, backend, open, editName, signOut, feedback }: {
  pairing: Extract<Pairing, { kind: 'solo' }>; backend: Backend; open: (spec: DialogSpec) => void
  editName: () => void; signOut: () => void; feedback: (message: string) => void
}) {
  const [copyError, setCopyError] = useState('')
  async function copy(share: boolean) {
    setCopyError('')
    try {
      if (share && navigator.share) {
        await navigator.share({ title: 'Mi código de Entre dos', text: pairing.code })
      } else {
        await navigator.clipboard.writeText(pairing.code)
        feedback('Código copiado.')
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setCopyError('Podés seleccionar y copiar el código directamente.')
      }
    }
  }
  return <>
    <Heading title="Entre dos">Pequeños gestos, grandes planes.</Heading>
    <section className="entry-card pairing-card">
      <h2>Mi código</h2>
      <p>Compartilo en privado con la persona con la que quieras vincularte. Vence a las 24 horas.</p>
      <code className="pair-code">{pairing.code}</code>
      <div className="pair-actions">
        <button type="button" className="button primary" onClick={() => void copy(false)}>
          <Copy size={17} aria-hidden="true" /> Copiar código
        </button>
        {typeof navigator.share === 'function' && <button type="button" className="button secondary" onClick={() => void copy(true)}>
          <Share size={17} aria-hidden="true" /> Compartir
        </button>}
      </div>
      {copyError && <Notice message={copyError} />}
      <TextButton onClick={() => open({
        title: 'Generar otro código',
        submit: 'Generar código',
        content: <p>El código anterior va a dejar de funcionar.</p>,
        action: async () => { await backend.renewCode(); return 'Código renovado.' },
      })}>Generar otro código</TextButton>
    </section>
    <section className="entry-card pairing-card">
      <h2>Vincularme</h2>
      <p>Si ya se vincularon antes, recuperan los saldos y el historial de esa misma pareja.</p>
      <button type="button" className="button primary full" onClick={() => open({
        title: 'Vincularme con mi pareja',
        submit: 'Vincular',
        content: <label>Código de la otra persona
          <input name="code" autoCapitalize="none" spellCheck={false} autoComplete="off" maxLength={64} required />
        </label>,
        action: async form => { await backend.link(String(form.get('code') ?? '')); return 'Pareja vinculada.' },
      })}><Link2 size={18} aria-hidden="true" /> Ingresar código de otra persona</button>
    </section>
    <section className="entry-card pairing-card">
      <h2>Tu cuenta</h2>
      <div className="pair-actions">
        <strong>{pairing.name}</strong>
        <TextButton onClick={editName}>Editar nombre</TextButton>
        <TextButton onClick={signOut}>Cerrar sesión</TextButton>
      </div>
    </section>
  </>
}

export function App({ backend }: { backend: Backend }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [data, setData] = useState<Dashboard | null>(null)
  const [page, setPage] = useState<Page>(readPage)
  const [modal, setModal] = useState<DialogSpec | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const loadRequest = useRef(0)
  const shownPair = useRef<string | null>(null)
  const pairId = pairing?.kind === 'linked' ? pairing.pairId : null
  const pairBackend = useMemo(() => pairId ? backend.forPair(pairId) : null, [backend, pairId])

  useEffect(() => backend.watchSession(next => {
    loadRequest.current++
    shownPair.current = null
    setPairing(null)
    setData(null)
    setModal(null)
    setMessage('')
    setError('')
    setSession(next)
  }, problem => { setError(problem.message); setSession(null) }), [backend])

  const refresh = useCallback(async (checkOnly = false) => {
    if (!session) return
    const request = ++loadRequest.current
    try {
      const latest = await backend.pairing()
      if (request !== loadRequest.current) return
      setPairing(latest)
      setError('')
      if (latest.kind === 'solo') {
        if (shownPair.current) {
          setModal(null)
          setPage('inicio')
          history.replaceState(null, '', location.pathname)
        }
        shownPair.current = null
        setData(null)
        return
      }
      if (checkOnly && shownPair.current === latest.pairId) return
      if (shownPair.current !== latest.pairId) {
        setData(null)
        setModal(null)
        if (shownPair.current) {
          setPage('inicio')
          history.replaceState(null, '', location.pathname)
        }
      }
      const loaded = await backend.forPair(latest.pairId).dashboard()
      if (request !== loadRequest.current) return
      shownPair.current = latest.pairId
      setData(loaded)
    } catch (problem) {
      if (request !== loadRequest.current) return
      if (problem instanceof BackendError && problem.code === 'denied') {
        shownPair.current = null
        setData(null)
        setPairing(null)
        setModal(null)
        setError('El acceso a los datos todavía no está habilitado o tu pareja cambió. Volvé a comprobar.')
        return
      }
      setError(problem instanceof Error ? problem.message : 'No se pudo cargar Entre dos.')
    }
  }, [session, backend])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    const restore = () => { if (document.visibilityState === 'visible') void refresh() }
    const syncPage = () => { setPage(readPage()); window.scrollTo(0, 0) }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !modal) void refresh(true)
    }, pairing?.kind === 'solo' ? 10000 : 20000)
    document.addEventListener('visibilitychange', restore)
    window.addEventListener('online', restore)
    window.addEventListener('hashchange', syncPage)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', restore)
      window.removeEventListener('online', restore)
      window.removeEventListener('hashchange', syncPage)
    }
  }, [refresh, pairing?.kind, modal])

  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => setMessage(''), 3300)
    return () => clearTimeout(timeout)
  }, [message])

  function go(next: Page) {
    if (next === page) return
    location.hash = next === 'inicio' ? '#inicio' : '#' + next
    setPage(next)
    setMessage('')
    window.scrollTo(0, 0)
  }

  function signOut() {
    setModal({
      title: 'Cerrar sesión',
      submit: 'Cerrar sesión',
      content: <p>Vas a volver al inicio de sesión.</p>,
      action: async () => { await backend.signOut(); return '' },
    })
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

  function unlink() {
    if (!pairBackend) return
    setModal({
      title: 'Desvincular pareja',
      submit: 'Confirmar desvinculación',
      content: <p>Se guardan los dos saldos y el historial. Solo vuelven a estar disponibles si se vinculan entre ustedes otra vez. Con otra persona, empiezan desde cero.</p>,
      action: async () => { await pairBackend.unlink(); return 'Pareja desvinculada.' },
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

  if (!data || !pairBackend) return <main className="entry">
    {pairing?.kind === 'solo' ? <PairingScreen pairing={pairing} backend={backend} open={setModal}
      editName={() => openProfile(pairing.name)} signOut={signOut} feedback={setMessage} />
      : <Heading title="Entre dos" />}
    {error && <><Notice message={error} /><TextButton onClick={() => void refresh()}>Volver a comprobar</TextButton></>}
    {error && !pairing && <TextButton onClick={signOut}>Cerrar sesión</TextButton>}
    {!error && pairing?.kind !== 'solo' && <p role="status">Cargando…</p>}
    <Feedback message={message} />
    {modal && <Dialog spec={modal} onClose={() => setModal(null)} onSuccess={success} />}
  </main>

  const screenProps = { data, backend: pairBackend, open: setModal }
  return <>
    <main className="shell" id="contenido">
      {error && <Notice message={error} />}
      {page === 'inicio' && <Home {...screenProps} go={go} />}
      {page === 'cupones' && <Coupons {...screenProps} revision={revision} />}
      {page === 'actividades' && <Activities {...screenProps} />}
      {page === 'historial' && <HistoryScreen data={data} backend={pairBackend} revision={revision}
        editName={() => openProfile(data.me.name)} signOut={signOut} unlink={unlink} />}
    </main>
    <Navigation page={page} go={go} />
    <Feedback message={message} />
    {modal && <Dialog spec={modal} onClose={() => setModal(null)} onSuccess={success} />}
  </>
}
