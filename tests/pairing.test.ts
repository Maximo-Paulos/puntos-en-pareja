import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import { freshCode, pairKey } from '../src/pairing.ts'
import { issue, linking, movement, pairRef, register, rulesEnvironment, seedCatalog, unlinking, verifiedGoogle } from './fixtures.ts'

test('Consent, expiration, single active pair, archive isolation and restoration', async () => {
  const env = await rulesEnvironment()
  try {
    const a = freshCode(), b = freshCode(), c = freshCode()
    const uidA = randomUUID(), uidB = randomUUID(), uidC = randomUUID()
    const A = env.authenticatedContext(uidA, verifiedGoogle).firestore() as unknown as Firestore
    const B = env.authenticatedContext(uidB, verifiedGoogle).firestore() as unknown as Firestore
    const C = env.authenticatedContext(uidC, verifiedGoogle).firestore() as unknown as Firestore
    const anonymous = env.unauthenticatedContext().firestore() as unknown as Firestore
    const ab = pairKey(a, b)
    const ac = pairKey(a, c)

    await assertFails(setDoc(doc(A, 'accounts', uidA), { id: a }))
    await Promise.all([register(A, uidA, a), register(B, uidB, b), register(C, uidC, c)])
    await assertFails(updateDoc(doc(A, 'accounts', uidA), { id: c }))
    const [originalA, codeB, codeC] = await Promise.all([issue(A, a), issue(B, b), issue(C, c)])
    const freshA = await issue(A, a)
    assert.notEqual(originalA, freshA)
    await assertFails(getDoc(doc(B, 'invites', originalA)))
    await assertFails(getDocs(collection(B, 'invites')))
    await assertFails(getDoc(doc(anonymous, 'invites', freshA)))
    await assertFails(getDoc(doc(B, 'accounts', uidA)))
    await assertFails(getDoc(doc(B, 'people', a)))
    const published = (await assertSucceeds(getDoc(doc(B, 'invites', freshA)))).data()!
    assert.deepEqual(Object.keys(published).sort(), ['createdAt', 'owner', 'usedAt', 'usedBy', 'usedPair'])
    assert.equal(published.owner, a)

    await assertFails(linking(A, a, a, freshA).commit())
    await assertFails(updateDoc(doc(A, 'people', a), { activePairId: ab, code: null, codeCreatedAt: null }))
    await assertFails(updateDoc(doc(A, 'invites', codeB), { usedAt: serverTimestamp(), usedBy: a, usedPair: ab }))
    await assertFails(linking(A, a, c, codeB).commit())

    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore() as unknown as Firestore
      await updateDoc(doc(db, 'invites', codeC), { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
    })
    await assertFails(getDoc(doc(A, 'invites', codeC)))
    await assertFails(linking(A, a, c, codeC).commit())
    const anotherC = await issue(C, c)

    const attempts = await Promise.allSettled([linking(B, b, a, freshA).commit(), linking(C, c, a, freshA).commit()])
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
    const wonB = attempts[0].status === 'fulfilled'
    const firstPair = wonB ? ab : ac
    const firstPartner = wonB ? b : c
    const otherDb = wonB ? B : C
    assert.equal((await getDoc(doc(A, 'people', a))).get('activePairId'), firstPair)
    assert.equal((await getDoc(doc(otherDb, 'people', firstPartner))).get('activePairId'), firstPair)
    assert.equal((await getDoc(doc(wonB ? C : B, 'people', wonB ? c : b))).get('activePairId'), null)
    await assertFails(getDoc(doc(B, 'invites', freshA)))
    await assertFails(linking(A, a, wonB ? c : b, wonB ? anotherC : codeB).commit())

    const meWallet = pairRef(A, firstPair, 'members', a)
    await assertFails(setDoc(meWallet, { balance: 20, lastOperation: null }))
    await assertSucceeds(setDoc(meWallet, { balance: 0, lastOperation: null }))
    await assertSucceeds(setDoc(pairRef(A, firstPair, 'members', firstPartner), { balance: 0, lastOperation: null }))
    let fixture!: Awaited<ReturnType<typeof seedCatalog>>
    await env.withSecurityRulesDisabled(async context => {
      fixture = await seedCatalog(context.firestore() as unknown as Firestore, firstPair, firstPartner)
    })
    const record = movement(firstPair, otherDb, {
      ...fixture.activities[0], kind: 'award', actorId: firstPartner, accountId: a, delta: 10,
    })
    const credit = writeBatch(otherDb)
    credit.set(record.record, record.payload)
    credit.update(record.account, { balance: 10, lastOperation: record.moveId })
    await assertSucceeds(credit.commit())

    const anotherMove = movement(firstPair, otherDb, {
      ...fixture.activities[0], kind: 'award', actorId: firstPartner, accountId: a, delta: 10,
    })
    const combined = unlinking(otherDb, a, firstPartner)
    combined.set(anotherMove.record, anotherMove.payload)
    combined.update(anotherMove.account, { balance: 20, lastOperation: anotherMove.moveId })
    await assertFails(combined.commit())

    await assertFails(updateDoc(doc(A, 'pairs', firstPair), { status: 'archived', archivedAt: serverTimestamp() }))
    await assertSucceeds(unlinking(otherDb, a, firstPartner).commit())
    await assertFails(getDoc(meWallet))
    await assertFails(getDoc(record.record))
    await assertFails(updateDoc(record.account, { balance: 100, lastOperation: record.moveId }))
    await assertFails(linking(A, a, firstPartner, freshA).commit())
    await assertFails(updateDoc(doc(A, 'pairs', firstPair), { status: 'active', archivedAt: null }))

    const different = wonB ? c : b
    const differentDb = wonB ? C : B
    const differentCode = await issue(differentDb, different)
    const secondPair = pairKey(a, different)
    await assertSucceeds(linking(A, a, different, differentCode).commit())
    const newWallet = pairRef(A, secondPair, 'members', a)
    await assertSucceeds(setDoc(newWallet, { balance: 0, lastOperation: null }))
    assert.equal((await getDoc(newWallet)).get('balance'), 0)
    await assertFails(getDoc(pairRef(differentDb, firstPair, 'ledger', record.moveId)))
    const restoreCode = await issue(otherDb, firstPartner)
    await assertFails(linking(A, a, firstPartner, restoreCode).commit())
    await assertSucceeds(unlinking(A, a, different).commit())
    const renewed = await issue(A, a)
    assert.notEqual(renewed, freshA)
    await assertSucceeds(linking(A, a, firstPartner, restoreCode).commit())
    assert.equal((await getDoc(meWallet)).get('balance'), 10)
    assert.equal((await getDoc(record.record)).get('delta'), 10)
    await assertFails(getDoc(doc(differentDb, 'people', a)))
  } finally {
    await env.cleanup()
  }
})

test('Two different invitations racing through one account leave exactly one active pair', async () => {
  const env = await rulesEnvironment()
  try {
    const [a, b, c] = [freshCode(), freshCode(), freshCode()]
    const uids = [randomUUID(), randomUUID(), randomUUID()]
    const [A, B, C] = uids.map(uid => env.authenticatedContext(uid, verifiedGoogle).firestore() as unknown as Firestore)
    await Promise.all([register(A, uids[0], a), register(B, uids[1], b), register(C, uids[2], c)])
    const [codeB, codeC] = await Promise.all([issue(B, b), issue(C, c)])
    const results = await Promise.allSettled([linking(A, a, b, codeB).commit(), linking(A, a, c, codeC).commit()])
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    const winning = results[0].status === 'fulfilled'
    const [kept, loose] = winning ? [B, C] : [C, B]
    const [keptId, looseId] = winning ? [b, c] : [c, b]
    const id = pairKey(a, keptId)
    assert.equal((await getDoc(doc(A, 'people', a))).get('activePairId'), id)
    assert.equal((await getDoc(doc(kept, 'people', keptId))).get('activePairId'), id)
    assert.equal((await getDoc(doc(loose, 'people', looseId))).get('activePairId'), null)
    await assertSucceeds(getDoc(doc(loose, 'invites', winning ? codeC : codeB)))
    await assertFails(getDoc(doc(loose, 'pairs', id)))
  } finally {
    await env.cleanup()
  }
})
