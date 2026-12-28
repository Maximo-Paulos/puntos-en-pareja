export interface Person {
  id: string
  name: string
  balance: number
}

export interface Activity {
  id: string
  title: string
  description: string
  points: number
  version: number
}

export interface Coupon extends Activity {
  fulfillerId: string
}

export type RedemptionStatus = 'pending' | 'confirmed' | 'fulfilled'

export interface Redemption {
  id: string
  title: string
  description: string
  points: number
  requesterId: string
  fulfillerId: string
  createdAt: string
  status: RedemptionStatus
}

export interface Movement {
  id: string
  title: string
  delta: number
  accountId: string
  actorId: string
  status: RedemptionStatus | null
  createdAt: string
}

export interface Dashboard {
  me: Person
  partner: Person | null
  activities: Activity[]
  coupons: Coupon[]
  recent: Movement[]
}
