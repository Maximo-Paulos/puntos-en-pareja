import type { Dashboard, Movement, Redemption } from './domain.ts'

export interface ResultPage<T> {
  items: T[]
  next: string | null
}

export interface Session {
  id: string
}

export interface ItemInput {
  title: string
  description: string
  points: number
}

export interface Operation {
  itemId: string
  version: number
  key: string
}

export type Pairing =
  | { kind: 'solo'; name: string; code: string }
  | { kind: 'linked'; name: string; pairId: string }

export interface Backend {
  watchSession: (callback: (session: Session | null) => void, onError: (error: Error) => void) => () => void
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  pairing: () => Promise<Pairing>
  link: (code: string) => Promise<void>
  renewCode: () => Promise<void>
  saveName: (name: string) => Promise<void>
  forPair: (pairId: string) => PairBackend
}

export interface PairBackend {
  unlink: () => Promise<void>
  dashboard: () => Promise<Dashboard>
  history: (cursor?: string) => Promise<ResultPage<Movement>>
  redemptions: (cursor?: string) => Promise<ResultPage<Redemption>>
  createActivity: (input: ItemInput) => Promise<void>
  createCoupon: (input: ItemInput, fulfiller: 'me' | 'partner') => Promise<void>
  editItem: (kind: 'activity' | 'coupon', id: string, version: number, input: ItemInput) => Promise<void>
  award: (operation: Operation) => Promise<void>
  redeem: (operation: Operation) => Promise<void>
  changeRedemption: (id: string, action: 'confirm' | 'fulfill') => Promise<void>
}

export class BackendError extends Error {
  code: 'denied' | 'conflict' | 'unavailable'
  constructor(code: BackendError['code'], message: string) {
    super(message)
    this.code = code
  }
}
