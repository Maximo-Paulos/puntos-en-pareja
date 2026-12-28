import type { Auth } from 'firebase/auth'
import { doc, getDoc, runTransaction, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore/lite'
import type { Firestore, Timestamp } from 'firebase/firestore/lite'
import { FirebaseError } from 'firebase/app'
import { BackendError } from './backend.ts'
import type { Pairing } from './backend.ts'
import { cleanCode, codeLifeMs, freshCode, isCode, pairKey } from './pairing.ts'
import { cleanName } from './validation.ts'

interface Profile {
  name: string
  activePairId: string | null
  code: string | null
  codeCreatedAt: Timestamp | null
}

export interface Pair {
  id: string
  me: string
  partner: string
}

export function createPairing(store: Firestore, auth: Auth) {
  const person = (id: string) => doc(store, 'people', id)
  const couple = (id: string) => doc(store, 'pairs', id)
  const invitation = (code: string) => doc(store, 'invites', code)

  async function self() {
    const user = auth.currentUser
    if (!user || !user.emailVerified) throw new BackendError('denied', 'Iniciá sesión con una cuenta de Google verificada.')
    const account = doc(store, 'accounts', user.uid)
    const existing = await getDoc(account)
    if (existing.exists()) return existing.get('id') as string
    const id = freshCode()
    const name = cleanName(user.displayName?.trim().slice(0, 60) || 'Mi perfil')
    try {
      return await runTransaction(store, async tx => {
        const latest = await tx.get(account)
        if (latest.exists()) return latest.get('id') as string
        tx.set(account, { id })
        tx.set(person(id), { name, activePairId: null, code: null, codeCreatedAt: null })
        return id
      })
    } catch (error) {
      // Two tabs can open the app before the first profile has committed.
      if (!(error instanceof FirebaseError) || error.code !== 'permission-denied') throw error
      const committed = await getDoc(account)
      if (!committed.exists()) throw error
      return committed.get('id') as string
    }
  }

  async function issueCode(id: string, force: boolean) {
    const target = person(id)
    const code = freshCode()
    return runTransaction(store, async tx => {
      const snapshot = await tx.get(target)
      const current = snapshot.data() as Profile
      if (current.activePairId) return { kind: 'linked', name: current.name, pairId: current.activePairId } as const
      if (!force && current.code && current.codeCreatedAt && current.codeCreatedAt.toMillis() + codeLifeMs > Date.now()) {
        return { kind: 'solo', name: current.name, code: current.code } as const
      }
      tx.set(invitation(code), { owner: id, createdAt: serverTimestamp(), usedBy: null, usedPair: null, usedAt: null })
      tx.update(target, { code, codeCreatedAt: serverTimestamp() })
      return { kind: 'solo', name: current.name, code } as const
    })
  }

  const invalidLink = () => new BackendError('conflict', 'El código no está disponible. Puede haber vencido o alguna cuenta ya está vinculada.')

  return {
    person,
    async pairing(): Promise<Pairing> {
      const id = await self()
      const record = (await getDoc(person(id))).data() as Profile
      if (record.activePairId) return { kind: 'linked', name: record.name, pairId: record.activePairId }
      if (record.code && record.codeCreatedAt && record.codeCreatedAt.toMillis() + codeLifeMs > Date.now()) {
        return { kind: 'solo', name: record.name, code: record.code }
      }
      return issueCode(id, false)
    },
    async currentPair(): Promise<Pair> {
      const me = await self()
      const personDoc = await getDoc(person(me))
      const id = personDoc.get('activePairId') as string | null
      if (!id) throw new BackendError('denied', 'Vinculate con tu pareja para consultar los datos.')
      const pair = await getDoc(couple(id))
      const first = pair.get('first') as string
      const second = pair.get('second') as string
      return { id, me, partner: first === me ? second : first }
    },
    async renewCode() {
      await issueCode(await self(), true)
    },
    async saveName(name: string) {
      await updateDoc(person(await self()), { name: cleanName(name) })
    },
    async link(value: string) {
      const code = cleanCode(value)
      if (!isCode(code)) throw new BackendError('conflict', 'Ingresá el código completo de 32 caracteres.')
      const me = await self()
      try {
        const invite = await getDoc(invitation(code))
        if (!invite.exists()) throw invalidLink()
        const partner = invite.get('owner') as string
        if (partner === me) throw new BackendError('conflict', 'Ingresá el código de la otra persona.')
        const id = pairKey(me, partner)
        const [first, second] = [me, partner].sort()
        const batch = writeBatch(store)
        batch.set(couple(id), {
          first, second, status: 'active', linkCode: code, linkedBy: me, linkedAt: serverTimestamp(), archivedAt: null,
        })
        const pointer = { activePairId: id, code: null, codeCreatedAt: null }
        batch.update(person(me), pointer)
        batch.update(person(partner), pointer)
        batch.update(invitation(code), { usedBy: me, usedPair: id, usedAt: serverTimestamp() })
        await batch.commit()
      } catch (error) {
        if (error instanceof FirebaseError && error.code === 'permission-denied') throw invalidLink()
        throw error
      }
    },
    async unlink(pair: Pair) {
      const batch = writeBatch(store)
      batch.update(couple(pair.id), { status: 'archived', archivedAt: serverTimestamp() })
      batch.update(person(pair.me), { activePairId: null })
      batch.update(person(pair.partner), { activePairId: null })
      await batch.commit()
    },
  }
}
