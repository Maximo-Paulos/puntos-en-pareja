import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getDoc, getDocs, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import { movement, pairRef, personFields, rulesEnvironment, seedPair, verifiedGoogle } from './fixtures.ts'

import { freshCode, pairKey } from '../src/pairing.ts'

let environment: RulesTestEnvironment
const ownerAuth = 'rules-luca-' + randomUUID()
const partnerAuth = 'rules-mara-' + randomUUID()
const ownerUid = freshCode()
const partnerUid = freshCode()
const pairId = pairKey(ownerUid, partnerUid)
const unrelatedUid = 'rules-other-' + randomUUID()
let owner: Firestore
let partner: Firestore
let fixture: Awaited<ReturnType<typeof seedPair>>

before(async () => {
  environment = await rulesEnvironment()
  owner = environment.authenticatedContext(ownerAuth, verifiedGoogle).firestore() as unknown as Firestore
  partner = environment.authenticatedContext(partnerAuth, verifiedGoogle).firestore() as unknown as Firestore
  await environment.withSecurityRulesDisabled(async ctx => {
    fixture = await seedPair(ctx.firestore() as unknown as Firestore, [ownerAuth, partnerAuth], [ownerUid, partnerUid])
  })
})
after(async () => { await environment?.cleanup() })

const balance = async (db: Firestore, uid: string) => (await getDoc(pairRef(db, pairId, 'members', uid))).get('balance')

function submit(db: Firestore, request: ReturnType<typeof movement>) {
  return runTransaction(db, async tx => {
    if ((await tx.get(request.record)).exists()) return
    const account = await tx.get(request.account)
    tx.set(request.record, request.payload)
    tx.update(request.account, { balance: account.get('balance') + request.payload.delta, lastOperation: request.moveId })
  })
}
function spend(db = owner, index = 0, key?: string) {
  const coupon = fixture.coupons[index]
  return movement(pairId, db, {
    ...coupon, key, kind: 'redeem', actorId: ownerUid, accountId: ownerUid, delta: -coupon.points,
  })
}
function grant(db = partner, to = ownerUid, index = 1, key?: string) {
  const activity = fixture.activities[index]
  return movement(pairId, db, {
    ...activity, key, kind: 'award', actorId: partnerUid, accountId: to, delta: activity.points,
  })
}

test('Only the two assigned verified Google accounts can read and write pair data', async () => {
  const anonymous = environment.unauthenticatedContext().firestore() as unknown as Firestore
  const outside = environment.authenticatedContext(unrelatedUid, verifiedGoogle).firestore() as unknown as Firestore
  const unverified = environment.authenticatedContext(ownerAuth, { ...verifiedGoogle, email_verified: false }).firestore() as unknown as Firestore
  const otherProvider = environment.authenticatedContext(ownerAuth, {
    ...verifiedGoogle, firebase: { sign_in_provider: 'password' },
  }).firestore() as unknown as Firestore
  for (const db of [anonymous, outside, unverified, otherProvider]) {
    await assertFails(getDoc(pairRef(db, pairId, 'members', ownerUid)))
    await assertFails(getDocs(collection(db, 'pairs', pairId, 'ledger')))
    await assertFails(setDoc(pairRef(db, pairId, 'members', unrelatedUid), { name: 'Tercera cuenta', balance: 0, lastOperation: null }))
  }
  await assertFails(setDoc(doc(outside, 'accounts', unrelatedUid), { id: ownerUid }))
  await assertFails(updateDoc(doc(owner, 'pairs', pairId), { first: unrelatedUid }))
  await assertFails(setDoc(pairRef(owner, pairId, 'members', unrelatedUid), { balance: 0, lastOperation: null }))
  await assertFails(getDoc(doc(partner, 'accounts', ownerAuth)))
  await assertFails(setDoc(doc(outside, 'people', unrelatedUid), personFields('Sin cuenta correspondiente')))
  assert.equal(await balance(owner, ownerUid), 0)
  assert.equal(await balance(partner, partnerUid), 0)
})

test('Both members can edit the catalog and their names; the coupon fulfiller stays fixed', async () => {
  const ref = pairRef(owner, pairId, 'activities', fixture.activities[0].id)
  await assertSucceeds(updateDoc(ref, { title: 'Compras de la semana', points: 11, version: 2 }))
  await assertFails(updateDoc(ref, { points: 12, version: 2 }))
  await assertFails(updateDoc(ref, { points: 0, version: 3 }))
  const coupon = pairRef(partner, pairId, 'coupons', fixture.coupons[2].id)
  await assertSucceeds(updateDoc(coupon, { description: 'Algo rico', version: 2 }))
  await assertFails(updateDoc(coupon, { fulfillerId: ownerUid, version: 3 }))
  await assertSucceeds(updateDoc(doc(owner, 'people', ownerUid), { name: 'Luca de prueba' }))
  await assertFails(updateDoc(doc(owner, 'people', partnerUid), { name: 'No permitido' }))
})

test('The ledger and balance require a matching new operation and the current catalog snapshot', async () => {
  const correct = grant()
  await assertFails(setDoc(correct.record, correct.payload))
  await assertFails(updateDoc(correct.account, { balance: 15, lastOperation: correct.moveId }))
  const wrongAmount = grant()
  wrongAmount.payload.delta *= 2
  await assertFails(submit(partner, wrongAmount))
  const wrongSnapshot = grant()
  wrongSnapshot.payload.description = 'Otra descripción'
  await assertFails(submit(partner, wrongSnapshot))
  await assertFails(submit(partner, grant(partner, partnerUid)))
  const wrongActor = grant(owner)
  await assertFails(submit(owner, wrongActor))
  const missingBefore = grant()
  const batch = writeBatch(partner)
  batch.set(missingBefore.record, missingBefore.payload)
  batch.update(missingBefore.account, { balance: 15, lastOperation: missingBefore.moveId })
  batch.update(pairRef(partner, pairId, 'members', partnerUid), { balance: 15, lastOperation: missingBefore.moveId })
  await assertFails(batch.commit())
  const extra = grant()
  const multiple = writeBatch(partner)
  multiple.set(correct.record, correct.payload)
  multiple.set(extra.record, extra.payload)
  multiple.update(correct.account, { balance: 30, lastOperation: correct.moveId })
  await assertFails(multiple.commit())
  assert.equal(await balance(owner, ownerUid), 0)
  assert.equal(await balance(partner, partnerUid), 0)

  const attempts = await Promise.allSettled([submit(partner, correct), submit(partner, correct)])
  assert.ok(attempts.some(attempt => attempt.status === 'fulfilled'))
  await assertSucceeds(submit(partner, correct))
  assert.equal(await balance(owner, ownerUid), 15)
  await assertFails(updateDoc(correct.account, { balance: 30, lastOperation: correct.moveId }))
  await assertFails(updateDoc(correct.record, { delta: 30 }))
  await assertFails(deleteDoc(correct.record))
  const activity = pairRef(owner, pairId, 'activities', fixture.activities[1].id)
  await assertSucceeds(updateDoc(activity, { points: 16, title: 'Tomar sol juntos', version: 2 }))
  const saved = await getDoc(correct.record)
  assert.equal(saved.get('title'), fixture.activities[1].title)
  assert.equal(saved.get('delta'), 15)
})

test('Concurrent and repeated redemptions cannot double-debit or leave a negative balance', async () => {
  await assertFails(submit(owner, spend()))
  const funding = grant(partner, ownerUid, 2)
  await assertSucceeds(submit(partner, funding))
  assert.equal(await balance(owner, ownerUid), 140)

  const [first, second] = [spend(), spend()]
  const completed = await Promise.allSettled([submit(owner, first), submit(owner, second)])
  assert.equal(completed.filter(result => result.status === 'fulfilled').length, 1)
  const saved = completed[0].status === 'fulfilled' ? first : second
  await assertSucceeds(submit(owner, saved))
  assert.equal(await balance(owner, ownerUid), 40)

  const ownCoupon = fixture.coupons[0]
  const selfRedeem = movement(pairId, partner, {
    ...ownCoupon, kind: 'redeem', actorId: partnerUid, accountId: partnerUid, delta: -ownCoupon.points,
  })
  // Give the fulfiller enough points, so denial exercises coupon ownership.
  const credit = movement(pairId, owner, {
    ...fixture.activities[2], kind: 'award', actorId: ownerUid, accountId: partnerUid, delta: 125,
  })
  await assertSucceeds(submit(owner, credit))
  await assertFails(submit(partner, selfRedeem))

  const edit = pairRef(owner, pairId, 'coupons', ownCoupon.id)
  await assertSucceeds(updateDoc(edit, { title: 'Masaje corto', points: 25, version: 2 }))
  await assertFails(submit(owner, spend()))
  const snapshot = (await getDoc(saved.record)).data()!
  assert.equal(snapshot.title, '15 min de masajes')
  assert.equal(snapshot.delta, -100)
  assert.equal(snapshot.version, 1)
  assert.equal((await getDoc(funding.record)).get('delta'), 125)

  const requestStatus = pairRef(owner, pairId, 'redemptionStatus', saved.moveId)
  const fulfillerStatus = pairRef(partner, pairId, 'redemptionStatus', saved.moveId)
  await assertFails(setDoc(requestStatus, { status: 'confirmed', confirmedAt: serverTimestamp() }))
  await assertFails(setDoc(fulfillerStatus, { status: 'fulfilled', fulfilledAt: serverTimestamp() }))
  await assertSucceeds(setDoc(fulfillerStatus, { status: 'confirmed', confirmedAt: serverTimestamp() }))
  await assertFails(updateDoc(requestStatus, { status: 'fulfilled', fulfilledAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(fulfillerStatus, { status: 'fulfilled', fulfilledAt: serverTimestamp() }))
  await assertFails(updateDoc(fulfillerStatus, { status: 'confirmed' }))
  await assertFails(deleteDoc(fulfillerStatus))
  assert.equal(await balance(owner, ownerUid), 40)
})
