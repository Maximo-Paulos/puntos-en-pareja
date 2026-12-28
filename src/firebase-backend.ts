import { FirebaseError, initializeApp } from 'firebase/app'
import type { FirebaseOptions } from 'firebase/app'
import {
  connectAuthEmulator, getAuth, getRedirectResult, GoogleAuthProvider,
  onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut,
} from 'firebase/auth'
import {
  collection, connectFirestoreEmulator, doc, documentId, getDoc, getDocs,
  getFirestore, limit, orderBy, query, runTransaction, serverTimestamp, setDoc, startAfter, where,
} from 'firebase/firestore/lite'
import type { QueryConstraint, Timestamp } from 'firebase/firestore/lite'
import { BackendError } from './backend.ts'
import type { Backend, ItemInput, Operation } from './backend.ts'
import type { Activity, Coupon, Dashboard, Movement, Person, Redemption, RedemptionStatus } from './domain.ts'
import { cleanItem } from './validation.ts'
import { createPairing } from './firebase-pairing.ts'
import type { Pair } from './firebase-pairing.ts'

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

  const pairing = createPairing(store, auth)
  async function firebaseCall<T>(work: () => Promise<T>) {
    try { return await work() } catch (error) { throw failure(error) }
  }
  function protectedCall<T>(expectedPair: string, work: (pair: Pair) => Promise<T>) {
    return firebaseCall(async () => {
      const pair = await pairing.currentPair()
      if (pair.id !== expectedPair) throw new BackendError('conflict', 'Tu pareja cambió. Volvé a abrir la pantalla.')
      return work(pair)
    })
  }

  async function wallets(pair: Pair) {
    const mine = pairDoc(pair, 'members', pair.me)
    const other = pairDoc(pair, 'members', pair.partner)
    const [first, second] = await Promise.all([getDoc(mine), getDoc(other)])
    if (first.exists() && second.exists()) return [first.data() as BalanceRecord, second.data() as BalanceRecord]
    try {
      return await runTransaction(store, async tx => {
        const mineNow = await tx.get(mine)
        const otherNow = await tx.get(other)
        const initial = { balance: 0, lastOperation: null }
        if (!mineNow.exists()) tx.set(mine, initial)
        if (!otherNow.exists()) tx.set(other, initial)
        return [mineNow.data() as BalanceRecord ?? initial, otherNow.data() as BalanceRecord ?? initial]
      })
    } catch (error) {
      if (!(error instanceof FirebaseError) || error.code !== 'permission-denied') throw error
      const committed = await Promise.all([getDoc(mine), getDoc(other)])
      if (!committed.every(snapshot => snapshot.exists())) throw error
      return committed.map(snapshot => snapshot.data() as BalanceRecord)
    }
  }

  async function ledgerPage(pair: Pair, count: number, onlyRedemptions: boolean, cursor?: string) {
    const ledger = pairCollection(pair, 'ledger')
    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'), limit(count)]
    if (onlyRedemptions) constraints.unshift(where('kind', '==', 'redeem'))
    if (cursor) {
      const anchor = await getDoc(doc(ledger, cursor))
      if (!anchor.exists()) throw new BackendError('conflict', 'El movimiento no está disponible.')
      constraints.push(startAfter(anchor))
    }
    const snapshot = await getDocs(query(ledger, ...constraints))
    return snapshot.docs.map(record => ({ id: record.id, ...(record.data() as LedgerEntry) }))
  }

  async function statuses(pair: Pair, ids: string[]) {
    const result = new Map<string, RedemptionStatus>()
    if (!ids.length) return result
    const snapshots = await getDocs(query(pairCollection(pair, 'redemptionStatus'), where(documentId(), 'in', ids)))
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

  function items<T extends Activity>(pair: Pair, name: string) {
    return getDocs(query(pairCollection(pair, name), orderBy('createdAt')))
      .then(result => result.docs.map(record => ({ id: record.id, ...record.data() }) as T))
  }

  function createItem(pair: Pair, name: string, data: ItemInput, fulfillerId?: string) {
    return setDoc(pairDoc(pair, name, crypto.randomUUID()), {
      ...cleanItem(data), version: 1, createdAt: serverTimestamp(),
      ...(fulfillerId ? { fulfillerId } : {}),
    })
  }

  function changePoints(expectedPair: string, kind: 'award' | 'redeem', operation: Operation) {
    return protectedCall(expectedPair, async pair => {
      const moveId = pair.me + '_' + operation.key
      const movement = pairDoc(pair, 'ledger', moveId)
      function checkReplay(data: LedgerEntry) {
        if (data.kind !== kind || data.itemId !== operation.itemId || data.version !== operation.version) {
          throw new BackendError('conflict', 'Esta confirmación pertenece a otra operación.')
        }
      }

      try {
        await runTransaction(store, async tx => {
          const existing = await tx.get(movement)
          if (existing.exists()) {
            checkReplay(existing.data() as LedgerEntry)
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
        })
      } catch (error) {
        // Rules can reject a racing replay before Firestore retries its transaction.
        if (!(error instanceof FirebaseError) || error.code !== 'permission-denied') throw error
        const committed = await getDoc(movement)
        if (!committed.exists()) throw error
        checkReplay(committed.data() as LedgerEntry)
      }
    })
  }

  return {
    watchSession(callback, onError) {
      if (!emulator) void getRedirectResult(auth).catch(error => onError(failure(error)))
      return onAuthStateChanged(auth, user => callback(user ? { id: user.uid } : null),
        error => onError(failure(error)))
    },
    async signIn() {
      try {
        const standalone = matchMedia('(display-mode: standalone)').matches
          || (navigator as Navigator & { standalone?: boolean }).standalone === true
        if (!emulator && standalone) await signInWithRedirect(auth, google)
        else await signInWithPopup(auth, google)
      } catch (error) {
        if (!emulator && error instanceof FirebaseError
            && ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error.code)) {
          try { await signInWithRedirect(auth, google) } catch (redirectError) { throw failure(redirectError) }
        } else throw failure(error)
      }
    },
    async signOut() {
      try { await signOut(auth) } catch (error) { throw failure(error) }
    },
    pairing: () => firebaseCall(pairing.pairing),
    link: code => firebaseCall(() => pairing.link(code)),
    renewCode: () => firebaseCall(pairing.renewCode),
    saveName: name => firebaseCall(() => pairing.saveName(name)),
    forPair: expectedPair => ({
      unlink: () => protectedCall(expectedPair, pairing.unlink),
      dashboard: () => protectedCall(expectedPair, async (pair): Promise<Dashboard> => {
        const [balances, mine, other] = await Promise.all([
          wallets(pair), getDoc(pairing.person(pair.me)), getDoc(pairing.person(pair.partner)),
        ])
        const me: Person = { id: pair.me, name: mine.get('name') as string, balance: balances[0].balance }
        const partner: Person = { id: pair.partner, name: other.get('name') as string, balance: balances[1].balance }
        const [activities, coupons, recent] = await Promise.all([
          items<Activity>(pair, 'activities'),
          items<Coupon>(pair, 'coupons'),
          ledgerPage(pair, 3, false).then(entries => resolveMovements(pair, entries)),
        ])
        return { me, partner, activities, coupons, recent }
      }),
      history: cursor => protectedCall(expectedPair, async pair => {
        const entries = await ledgerPage(pair, 21, false, cursor)
        const items = await resolveMovements(pair, entries.slice(0, 20))
        return { items, next: entries.length > 20 ? items.at(-1)!.id : null }
      }),
      redemptions: cursor => protectedCall(expectedPair, async pair => {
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
      createActivity: input => protectedCall(expectedPair, pair => createItem(pair, 'activities', input)),
      createCoupon: (input, fulfiller) => protectedCall(expectedPair, pair =>
        createItem(pair, 'coupons', input, fulfiller === 'me' ? pair.me : pair.partner)),
      editItem: (kind, id, version, input) => protectedCall(expectedPair, pair => runTransaction(store, async tx => {
        const target = pairDoc(pair, kind === 'coupon' ? 'coupons' : 'activities', id)
        const existing = await tx.get(target)
        if (!existing.exists() || existing.get('version') !== version) {
          throw new BackendError('conflict', 'El elemento cambió o no está disponible. Volvé a abrirlo.')
        }
        tx.update(target, { ...cleanItem(input), version: version + 1 })
      })),
      award: operation => changePoints(expectedPair, 'award', operation),
      redeem: operation => changePoints(expectedPair, 'redeem', operation),
      changeRedemption: (id, action) => protectedCall(expectedPair, pair => runTransaction(store, async tx => {
        const target = pairDoc(pair, 'redemptionStatus', id)
        const current = await tx.get(target)
        if (action === 'confirm') {
          if (!current.exists()) tx.set(target, { status: 'confirmed', confirmedAt: serverTimestamp() })
          return
        }
        if (!current.exists()) throw new BackendError('conflict', 'Confirmá el canje antes de marcarlo cumplido.')
        if (current.get('status') === 'confirmed') tx.update(target, { status: 'fulfilled', fulfilledAt: serverTimestamp() })
      })),
    }),
  }
}
