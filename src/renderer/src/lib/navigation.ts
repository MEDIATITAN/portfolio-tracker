import type { DisplayClass } from '@shared/displayClass'

export type Page =
  | 'dashboard'
  | 'positions'
  | 'pnl'
  | 'analyse'
  | 'transactions'
  | 'budget'
  | 'savingsPlans'
  | 'simulation'
export type ClassFilter = DisplayClass | 'ALL'
