import test from 'node:test'
import assert from 'node:assert/strict'
import { BackendError } from '../src/backend.ts'
import { registerOperation } from '../src/operations.ts'
import { cleanItem, cleanName } from '../src/validation.ts'

test('Normalizes the text of profiles and catalog entries', () => {
  assert.equal(cleanName('  Luca  '), 'Luca')
  assert.deepEqual(cleanItem({ title: '  Preparar el mate ', description: ' ', points: 15 }),
    { title: 'Preparar el mate', description: '', points: 15 })
  assert.throws(() => cleanName('  '), BackendError)
  assert.throws(() => cleanItem({ title: '  ', description: '', points: 1 }), BackendError)
  assert.throws(() => cleanItem({ title: 'Título', description: 'x'.repeat(241), points: 1 }), BackendError)
})

test('Validates exact positive integer points', () => {
  for (const points of [0, -1, 0.5, Infinity, NaN, 1_000_001]) {
    assert.throws(() => cleanItem({ title: 'Plan', description: '', points }), BackendError)
  }
  for (const points of [1, 1_000_000]) {
    assert.equal(cleanItem({ title: 'Plan', description: '', points }).points, points)
  }
})

test('Keeps an operation ID after a lost response and rotates it after success', async () => {
  const item = { id: 'synthetic-item', title: 'Mate', description: '', points: 10, version: 1 }
  let original = ''
  await assert.rejects(registerOperation('award', 'synthetic-user', item, async operation => {
    original = operation.key
    throw new BackendError('unavailable', 'Respuesta interrumpida')
  }))
  await registerOperation('award', 'synthetic-user', item, async operation => assert.equal(operation.key, original))
  await registerOperation('award', 'synthetic-user', item, async operation => assert.notEqual(operation.key, original))
})

test('Personal codes normalize pasted formatting and the relationship key is order-independent', async () => {
  const { cleanCode, freshCode, isCode, pairKey } = await import('../src/pairing.ts')
  const first = freshCode()
  const second = freshCode()
  assert.ok(isCode(first) && isCode(second))
  assert.notEqual(first, second)
  assert.equal(cleanCode(first.slice(0, 8).toUpperCase() + '- ' + first.slice(8)), first)
  assert.equal(pairKey(first, second), pairKey(second, first))
})
