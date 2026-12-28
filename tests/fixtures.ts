import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import type { Firestore, WriteBatch } from 'firebase/firestore'
import { freshCode, pairKey } from '../src/pairing.ts'

export const projectId = 'demo-entre-dos'
export const names = { owner: 'Luca', partner: 'Mara' }
export const verifiedGoogle = { email_verified: true, firebase: { sign_in_provider: 'google.com' as const } }

export async function rulesEnvironment() {
  if (!process.env.FIRESTORE_EMULATOR_HOST?.match(/^127\.0\.0\.1:\d+$/)) {
    throw new Error('Las pruebas solo se ejecutan con FIRESTORE_EMULATOR_HOST en loopback.')
  }
  return initializeTestEnvironment({
    projectId,
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  })
}

export const pairRef = (db: Firestore, pairId: string, collection: string, id: string) =>
  doc(db, 'pairs', pairId, collection, id)

export const personFields = (name: string, activePairId: string | null = null) =>
  ({ name, activePairId, code: null, codeCreatedAt: null })

export function register(db: Firestore, uid: string, id: string, name = 'Perfil sintético') {
  const batch = writeBatch(db)
  batch.set(doc(db, 'accounts', uid), { id })
  batch.set(doc(db, 'people', id), personFields(name))
  return batch.commit()
}

export function issue(db: Firestore, id: string, code = freshCode()) {
  const batch = writeBatch(db)
  batch.set(doc(db, 'invites', code), { owner: id, createdAt: serverTimestamp(), usedBy: null, usedPair: null, usedAt: null })
  batch.update(doc(db, 'people', id), { code, codeCreatedAt: serverTimestamp() })
  return batch.commit().then(() => code)
}

export function linking(db: Firestore, by: string, receiver: string, code: string) {
  const pairId = pairKey(by, receiver)
  const [first, second] = [by, receiver].sort()
  const batch = writeBatch(db)
  batch.set(doc(db, 'pairs', pairId), {
    first, second, linkedBy: by, linkCode: code, status: 'active', linkedAt: serverTimestamp(), archivedAt: null,
  })
  const pointer = { activePairId: pairId, code: null, codeCreatedAt: null }
  batch.update(doc(db, 'people', by), pointer)
  batch.update(doc(db, 'people', receiver), pointer)
  batch.update(doc(db, 'invites', code), { usedBy: by, usedPair: pairId, usedAt: serverTimestamp() })
  return batch
}

export function unlinking(db: Firestore, a: string, b: string, batch: WriteBatch = writeBatch(db)) {
  const id = pairKey(a, b)
  batch.update(doc(db, 'pairs', id), { status: 'archived', archivedAt: serverTimestamp() })
  batch.update(doc(db, 'people', a), { activePairId: null })
  batch.update(doc(db, 'people', b), { activePairId: null })
  return batch
}

export async function seedPair(db: Firestore, users: readonly [string, string], people: readonly [string, string]) {
  const [first, second] = [...people].sort()
  const pairId = pairKey(first, second)
  const batch = writeBatch(db)
  batch.set(doc(db, 'pairs', pairId), {
    first, second, linkedBy: first, linkCode: freshCode(), status: 'active', linkedAt: new Date(), archivedAt: null,
  })
  users.forEach((uid, index) => batch.set(doc(db, 'accounts', uid), { id: people[index] }))
  batch.set(doc(db, 'people', people[0]), personFields(names.owner, pairId))
  batch.set(doc(db, 'people', people[1]), personFields(names.partner, pairId))
  for (const id of people) batch.set(pairRef(db, pairId, 'members', id), { balance: 0, lastOperation: null })
  await batch.commit()
  return seedCatalog(db, pairId, people[1])
}

export async function seedCatalog(db: Firestore, pairId: string, partner: string) {
  const batch = writeBatch(db)
  const activities = [
    { id: randomUUID(), title: 'Compra en el súper', description: 'Hacer las compras de la semana', points: 10, version: 1 },
    { id: randomUUID(), title: 'Acompañar a tomar sol', description: 'Un rato al aire libre', points: 15, version: 1 },
    { id: randomUUID(), title: 'Preparar el mate', description: 'Un descanso para compartir', points: 125, version: 1 },
  ]
  const coupons = [
    { id: randomUUID(), title: '15 min de masajes', description: 'Un mimo para vos', points: 100, version: 1, fulfillerId: partner },
    { id: randomUUID(), title: 'Elegir la película', description: 'Plan de sillón', points: 50, version: 1, fulfillerId: partner },
    { id: randomUUID(), title: 'Desayuno sorpresa', description: 'Empezar lindo el día', points: 80, version: 1, fulfillerId: partner },
  ]
  const now = Date.now()
  for (const [kind, items] of [['activities', activities], ['coupons', coupons]] as const) {
    items.forEach(({ id, ...data }, index) => batch.set(pairRef(db, pairId, kind, id), {
      ...data, createdAt: new Date(now + index * 1000),
    }))
  }
  await batch.commit()
  return { activities, coupons }
}

export function movement(pairId: string, db: Firestore, data: {
  key?: string; kind: 'award' | 'redeem'; id: string; version: number; title: string; description: string;
  actorId: string; accountId: string; delta: number; fulfillerId?: string | null
}) {
  const { key = randomUUID(), id: itemId, kind, version, title, description, actorId, accountId, delta, fulfillerId = null } = data
  const moveId = actorId + '_' + key
  const record = pairRef(db, pairId, 'ledger', moveId)
  const account = pairRef(db, pairId, 'members', accountId)
  const payload = { key, itemId, kind, version, title, description, actorId, accountId, delta, fulfillerId, createdAt: serverTimestamp() }
  return { moveId, record, account, payload }
}
