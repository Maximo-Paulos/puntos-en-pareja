import { BackendError } from './backend.ts'
import type { Operation } from './backend.ts'
import type { Activity } from './domain.ts'

// A retry after an interrupted response reuses the same confirmation in this tab.
const pendingKeys = new Map<string, string>()
export async function registerOperation(
  kind: 'award' | 'redeem',
  memberId: string,
  item: Activity,
  submit: (operation: Operation) => Promise<void>,
) {
  const storageKey = ['entre-dos', memberId, kind, item.id, item.version].join(':')
  let key = pendingKeys.get(storageKey)
  try { key ??= sessionStorage.getItem(storageKey) ?? undefined } catch { /* Storage may be disabled. */ }
  key ??= crypto.randomUUID()
  pendingKeys.set(storageKey, key)
  try { sessionStorage.setItem(storageKey, key) } catch { /* Keep the in-memory key. */ }
  function forget() {
    pendingKeys.delete(storageKey)
    try { sessionStorage.removeItem(storageKey) } catch { /* No persistent key to remove. */ }
  }
  try {
    await submit({ itemId: item.id, version: item.version, key })
    forget()
  } catch (error) {
    if (error instanceof BackendError && error.code !== 'unavailable') forget()
    throw error
  }
}
