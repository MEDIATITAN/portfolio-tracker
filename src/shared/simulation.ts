import type { Position } from './types'
import type { PositionValue } from './valueCalc'
import { displayClass, type DisplayClass } from './displayClass'

/**
 * Simulation: "Was wäre mein Depot wert, wenn Asset X bei Kurs Y stünde?"
 *
 * Je Position lässt sich ENTWEDER ein Zielkurs in Euro ODER eine Veränderung in Prozent angeben.
 * Positionen ohne Angabe bleiben beim heutigen Kurs, Cash bleibt immer unverändert.
 */
export type SimulationMode = 'PRICE' | 'PERCENT'

export interface SimulationAdjustment {
  mode: SimulationMode
  value: number
}

/** Angaben je Positions-ID. Als Objekt statt Map, weil es so als JSON gespeichert wird. */
export type SimulationAdjustments = Record<string, SimulationAdjustment>

export interface SimulationScenario {
  id: number
  name: string
  adjustments: SimulationAdjustments
  createdAt: string
  updatedAt: string
}

export interface NewSimulationScenario {
  name: string
  adjustments: SimulationAdjustments
}

export interface SimulationScenarioUpdate extends NewSimulationScenario {
  id: number
}

export interface SimulationRow {
  position: Position
  cls: DisplayClass
  /** Kurs je Einheit in Euro heute, null bei Cash. */
  priceEur: number | null
  /** Simulierter Kurs je Einheit in Euro, null bei Cash. */
  simPriceEur: number | null
  valueEur: number
  simValueEur: number
  adjustment: SimulationAdjustment | null
}

export interface SimulationResult {
  rows: SimulationRow[]
  totalEur: number
  simTotalEur: number
  /** Positionen mit Bestand, aber ohne Kurs - sie fehlen in beiden Summen. */
  withoutPrice: Position[]
}

/** Nur endliche Zahlen, Kurse nicht negativ, Veränderungen nicht unter -100 %. */
export function isValidAdjustment(a: unknown): a is SimulationAdjustment {
  if (typeof a !== 'object' || a === null) return false
  const { mode, value } = a as Record<string, unknown>
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (mode === 'PRICE') return value >= 0
  if (mode === 'PERCENT') return value >= -100
  return false
}

/** Wehrhaft gelesen: unbekannte oder unsinnige Einträge fallen still weg. */
export function sanitizeAdjustments(raw: unknown): SimulationAdjustments {
  if (typeof raw !== 'object' || raw === null) return {}
  const out: SimulationAdjustments = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d+$/.test(key) || !isValidAdjustment(value)) continue
    out[key] = { mode: value.mode, value: value.value }
  }
  return out
}

export function simulate(
  values: PositionValue[],
  adjustments: SimulationAdjustments
): SimulationResult {
  const rows: SimulationRow[] = []
  const withoutPrice: Position[] = []
  let totalEur = 0
  let simTotalEur = 0

  for (const v of values) {
    const { position } = v
    const cls = displayClass(position)
    const isCash = position.assetClass === 'CASH_OTHER'
    if (!isCash && position.quantity <= 1e-9) continue
    if (v.valueEur === null) {
      withoutPrice.push(position)
      continue
    }
    // Leere Konten tragen nichts bei und machen die Tabelle nur länger.
    if (isCash && v.valueEur === 0) continue

    const adjustment = isCash ? null : (adjustments[String(position.id)] ?? null)
    const priceEur = isCash ? null : v.priceEur
    let factor = 1
    if (adjustment && adjustment.mode === 'PERCENT') factor = 1 + adjustment.value / 100
    // Über das Kursverhältnis statt Stückzahl mal Kurs: bei Rohstoffen sind Kurs- und
    // Mengeneinheit verschieden (Kurs je Unze, Bestand in Gramm).
    if (adjustment && adjustment.mode === 'PRICE' && priceEur !== null && priceEur > 0) {
      factor = adjustment.value / priceEur
    }

    const simValueEur = v.valueEur * factor
    rows.push({
      position,
      cls,
      priceEur,
      simPriceEur: priceEur === null ? null : priceEur * factor,
      valueEur: v.valueEur,
      simValueEur,
      adjustment
    })
    totalEur += v.valueEur
    simTotalEur += simValueEur
  }

  rows.sort((a, b) => b.valueEur - a.valueEur)
  return { rows, totalEur, simTotalEur, withoutPrice }
}

export interface WeightRow {
  key: string
  label: string
  share: number
  simShare: number
}

/** Anteile heute und simuliert, gruppiert nach einem Schlüssel (Position oder Anlageklasse). */
export function weights(
  result: SimulationResult,
  groupOf: (row: SimulationRow) => { key: string; label: string }
): WeightRow[] {
  const groups = new Map<string, { label: string; value: number; simValue: number }>()
  for (const row of result.rows) {
    const { key, label } = groupOf(row)
    const g = groups.get(key) ?? { label, value: 0, simValue: 0 }
    g.value += row.valueEur
    g.simValue += row.simValueEur
    groups.set(key, g)
  }
  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      label: g.label,
      share: result.totalEur > 0 ? g.value / result.totalEur : 0,
      simShare: result.simTotalEur > 0 ? g.simValue / result.simTotalEur : 0
    }))
    .sort((a, b) => b.simShare - a.simShare)
}
