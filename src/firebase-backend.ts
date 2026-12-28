import { initializeApp } from 'firebase/app'
import type { FirebaseOptions } from 'firebase/app'
import {
  connectAuthEmulator, getAuth, getRedirectResult, GoogleAuthProvider,
  onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut,
} from 'firebase/auth'
import {
  collection, connectFirestoreEmulator, doc, documentId, getDocFromServer, getDocsFromServer,
  getFirestore, limit, orderBy, query, runTransaction, serverTimestamp, setDoc, startAfter, where,
} from 'firebase/firestore'
import type { DocumentData, QueryConstraint, QueryDocumentSnapshot, Timestamp } from 'firebase/firestore'
import { FirebaseError } from 'firebase/app'
import { BackendError } from './backend.ts'
import type { Backend, ItemInput, Operation } from './backend.ts'
import type { Activity, Coupon, Dashboard, Movement, Person, Redemption, RedemptionStatus } from './domain.ts'
import { cleanItem, cleanName } from './validation.ts'

interface Pair {
  id: string
  me: string
  partner: string
}
interface LedgerEntry {
  kind: 'award' | 'redeem'
  itemId: string
  version: number
  title: string
  description: string
  delta: number
  accountId: string
  actorId: string
  fulfillerId: string | null
  createdAt: Timestamp
}
interface BalanceRecord {
  name: string
  balance: number
  lastOperation: string | null
}

function failure(error: unknown): Error {
  if (error instanceof BackendError) return error
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return new BackendError('conflict', 'El inicio de sesión se canceló.')
      case 'auth/popup-blocked':
        return new BackendError('conflict', 'Habilitá la ventana de Google para iniciar sesión.')
      case 'permission-denied':
        return new BackendError('denied', 'No tenés permiso para realizar esta acción.')
      case 'unavailable':
      case 'auth/network-request-failed':
      case 'deadline-exceeded':
        return new BackendError('unavailable', 'No hay conexión con Entre dos. Volvé a intentar.')
    }
  }
  return new BackendError('unavailable', 'Ocurrió un problema. Probá de nuevo.')
}

export function createFirebaseBackend(options: FirebaseOptions, emulator = false): Backend {
  const application = initializeApp(options)
  const auth = getAuth(application)
  const store = getFirestore(application)
  const google = new GoogleAuthProvider()
  google.setCustomParameters({ prompt: 'select_account' })
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:19099', { disableWarnings: true })
    connectFirestoreEmulator(store, '127.0.0.1', 18080)
  }

  function pairCollection(pair: Pair, name: string) {
    return collection(store, 'pairs', pair.id, name)
  }
  function pairDoc(pair: Pair, name: string, id: string) {
    return doc(pairCollection(pair, name), id)
  }

  async function pairForUser(): Promise<Pair> {
    const user = auth.currentUser
    if (!user || !user.emailVerified) throw new BackendError('denied', 'Iniciá sesión con una cuenta de Google verificada.')
    const { uid } = user
    const access = await getDocFromServer(doc(store, 'access', uid))
    if (!access.exists()) throw new BackendError('denied', 'Esta cuenta todavía no tiene acceso a una pareja.')
    const pairId = access.get('pairId') as string
    const pair = await getDocFromServer(doc(store, 'pairs', pairId))
    const owner = pair.get('ownerUid') as string
    const partner = pair.get('partnerUid') as string
    return { id: pairId, me: uid, partner: uid === owner ? partner : owner }
  }

  async function protectedCall<T>(work: (pair: Pair) => Promise<T>) {
    try { return await work(await pairForUser()) } catch (error) { throw failure(error) }
  }

  async function ledgerPage(pair: Pair, count: number, onlyRedemptions: boolean, cursor?: string) {
    const ledger = pairCollection(pair, 'ledger')
    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'), limit(count)]
    if (onlyRedemptions) constraints.unshift(where('kind', '==', 'redeem'))
    if (cursor) {
      const anchor = await getDocFromServer(doc(ledger, cursor))
      if (!anchor.exists()) throw new BackendError('conflict', 'El movimiento no está disponible.')
      constraints.push(startAfter(anchor))
    }
    const snapshot = await getDocsFromServer(query(ledger, ...constraints))
    return snapshot.docs.map(record => ({ id: record.id, ...(record.data() as LedgerEntry) }))
  }

  async function statuses(pair: Pair, ids: string[]) {
    const result = new Map<string, RedemptionStatus>()
    if (!ids.length) return result
    const snapshots = await getDocsFromServer(query(pairCollection(pair, 'redemptionStatus'), where(documentId(), 'in', ids)))
    snapshots.forEach(snapshot => result.set(snapshot.id, snapshot.get('status') as RedemptionStatus))
    return result
  }

  async function resolveMovements(pair: Pair, entries: Awaited<ReturnType<typeof ledgerPage>>): Promise<Movement[]> {
    const current = await statuses(pair, entries.filter(entry => entry.kind === 'redeem').map(entry => entry.id))
    return entries.map(entry => ({
      id: entry.id, title: entry.title, delta: entry.delta, accountId: entry.accountId, actorId: entry.actorId,
      status: entry.kind === 'redeem' ? current.get(entry.id) ?? 'pending' : null,
      createdAt: entry.createdAt.toDate().toISOString(),
    }))
  }

  function profile(record: QueryDocumentSnapshot<DocumentData>): Person {
    const data = record.data() as BalanceRecord
    return { id: record.id, name: data.name, balance: data.balance }
  }

  function items<T extends Activity>(pair: Pair, name: string) {
    return getDocsFromServer(query(pairCollection(pair, name), orderBy('createdAt')))
      .then(result => result.docs.map(record => ({ id: record.id, ...record.data() }) as T))
  }

  function createItem(pair: Pair, name: string, data: ItemInput, fulfillerId?: string) {
    return setDoc(pairDoc(pair, name, crypto.randomUUID()), {
      ...cleanItem(data), version: 1, createdAt: serverTimestamp(),
      ...(fulfillerId ? { fulfillerId } : {}),
    })
  }

  function changePoints(kind: 'award' | 'redeem', operation: Operation) {
    return protectedCall(pair => runTransaction(store, async tx => {
      const moveId = pair.me + '_' + operation.key
      const movement = pairDoc(pair, 'ledger', moveId)
      const existing = await tx.get(movement)
      if (existing.exists()) {
        const data = existing.data() as LedgerEntry
        if (data.kind !== kind || data.itemId !== operation.itemId || data.version !== operation.version) {
          throw new BackendError('conflict', 'Esta confirmación pertenece a otra operación.')
        }
        return
      }
      const award = kind === 'award'
      const accountId = award ? pair.partner : pair.me
      const account = pairDoc(pair, 'members', accountId)
      const catalog = pairDoc(pair, award ? 'activities' : 'coupons', operation.itemId)
      const balance = await tx.get(account)
      const item = await tx.get(catalog)
      if (!balance.exists()) throw new BackendError('conflict', 'Tu pareja todavía tiene que completar su perfil.')
      if (!item.exists() || item.get('version') !== operation.version) {
        throw new BackendError('conflict', 'El valor cambió. Volvé a abrir el elemento para revisarlo.')
      }
      const { points, title, description, fulfillerId } = item.data() as Coupon
      if (!award && fulfillerId !== pair.partner) {
        throw new BackendError('denied', 'Solo podés canjear cupones que cumple tu pareja.')
      }
      const delta = award ? points : -points
      const nextBalance = (balance.get('balance') as number) + delta
      if (nextBalance < 0) throw new BackendError('conflict', 'Todavía no tenés puntos suficientes.')
      tx.set(movement, {
        ...operation, kind, title, description, delta, accountId,
        actorId: pair.me, fulfillerId: award ? null : fulfillerId, createdAt: serverTimestamp(),
      })
      tx.update(account, { balance: nextBalance, lastOperation: moveId })
    }))
  }

  return {
    watchSession(callback, onError) {
      if (!emulator) void getRedirectResult(auth).catch(error => onError(failure(error)))
      return onAuthStateChanged(auth, user => callback(user ? { id: user.uid, email: user.email, name: user.displayName } : null),
        error => onError(failure(error)))
    },
    async signIn() {
      try {
        const standalone = matchMedia('(display-mode: standalone)').matches
          || (navigator as Navigator & { standalone?: boolean }).standalone === true
        if (!emulator && standalone) await signInWithRedirect(auth, google)
        else await signInWithPopup(auth, google)
      } catch (error) { throw failure(error) }
    },
    async signOut() {
      try { await signOut(auth) } catch (error) { throw failure(error) }
    },
    saveName: name => protectedCall(pair => runTransaction(store, async tx => {
      const person = pairDoc(pair, 'members', pair.me)
      const existing = await tx.get(person)
      const value = cleanName(name)
      if (existing.exists()) tx.update(person, { name: value })
      else tx.set(person, { name: value, balance: 0, lastOperation: null })
    })),
    dashboard: () => protectedCall(async (pair): Promise<Dashboard> => {
      const snapshot = await getDocsFromServer(pairCollection(pair, 'members'))
      const people = snapshot.docs.map(profile)
      const me = people.find(person => person.id === pair.me)
      if (!me) throw new BackendError('needs-profile', 'Completá tu nombre para empezar.')
      const [activities, coupons, recent] = await Promise.all([
        items<Activity>(pair, 'activities'),
        items<Coupon>(pair, 'coupons'),
        ledgerPage(pair, 3, false).then(entries => resolveMovements(pair, entries)),
      ])
      return { me, partner: people.find(person => person.id === pair.partner) ?? null, activities, coupons, recent }
    }),
    history: cursor => protectedCall(async pair => {
      const entries = await ledgerPage(pair, 21, false, cursor)
      const items = await resolveMovements(pair, entries.slice(0, 20))
      return { items, next: entries.length > 20 ? items.at(-1)!.id : null }
    }),
    redemptions: cursor => protectedCall(async pair => {
      const entries = await ledgerPage(pair, 21, true, cursor)
      const visible = entries.slice(0, 20)
      const current = await statuses(pair, visible.map(entry => entry.id))
      const items = visible.map((entry): Redemption => ({
        id: entry.id, title: entry.title, description: entry.description, points: -entry.delta,
        requesterId: entry.actorId, fulfillerId: entry.fulfillerId!,
        createdAt: entry.createdAt.toDate().toISOString(), status: current.get(entry.id) ?? 'pending',
      }))
      return { items, next: entries.length > 20 ? items.at(-1)!.id : null }
    }),
    createActivity: input => protectedCall(pair => createItem(pair, 'activities', input)),
    createCoupon: (input, fulfiller) => protectedCall(pair =>
      createItem(pair, 'coupons', input, fulfiller === 'me' ? pair.me : pair.partner)),
    editItem: (kind, id, version, input) => protectedCall(pair => runTransaction(store, async tx => {
      const target = pairDoc(pair, kind === 'coupon' ? 'coupons' : 'activities', id)
      const existing = await tx.get(target)
      if (!existing.exists() || existing.get('version') !== version) {
        throw new BackendError('conflict', 'El elemento cambió o no está disponible. Volvé a abrirlo.')
      }
      tx.update(target, { ...cleanItem(input), version: version + 1 })
    })),
    award: operation => changePoints('award', operation),
    redeem: operation => changePoints('redeem', operation),
    changeRedemption: (id, action) => protectedCall(pair => runTransaction(store, async tx => {
      const target = pairDoc(pair, 'redemptionStatus', id)
      const current = await tx.get(target)
      if (action === 'confirm') {
        if (!current.exists()) tx.set(target, { status: 'confirmed', confirmedAt: serverTimestamp() })
        return
      }
      if (!current.exists()) throw new BackendError('conflict', 'Confirmá el canje antes de marcarlo cumplido.')
      if (current.get('status') === 'confirmed') tx.update(target, { status: 'fulfilled', fulfilledAt: serverTimestamp() })
    })),
  }
}
