import type { HistoricalFxEntry, HistoricalPriceEntry } from '@shared/types'
import type { PositionValue } from '@shared/valueCalc'
import { buildPriceEurLookup } from './historicalSeries'
import { rangeStart, type TimeRange } from './timeRange'

/**
 * Rendite der heutigen Bestände im gewählten Zeitraum, in Prozent.
 *
 * Ein reiner Vergleich "Depotwert am Anfang vs. heute" misst Zukäufe mit, sobald im Zeitraum
 * gekauft wurde. Deshalb wird je Position gerechnet: Ausgangswert ist der Kurs am Zeitraumanfang,
 * bei einem Kauf innerhalb des Zeitraums der bezahlte Einstandspreis. Cash zählt mit Gewinn 0
 * zum Ausgangswert, weil es Teil des Vermögens ist, sich aber nicht bewegt.
 *
 * Für "Alle" gibt es keinen Anfang - dort gilt die Rendite seit Kauf (null hier).
 */
export function rangeReturnPercent(
  values: PositionValue[],
  historicalPrices: HistoricalPriceEntry[],
  historicalFxRates: HistoricalFxEntry[],
  range: TimeRange
): number | null {
  if (range === 'ALL') return null
  const startMs = rangeStart(range)
  const startDay = new Date(startMs).toISOString().slice(0, 10)
  const priceEurOn = buildPriceEurLookup(historicalPrices, historicalFxRates)
  let base = 0
  let gain = 0

  for (const v of values) {
    const { position } = v
    if (position.quantity <= 1e-9 || v.valueEur === null) continue
    if (position.assetClass === 'CASH_OTHER' || !position.identifier) {
      base += v.valueEur
      continue
    }
    const boughtMs = new Date(position.purchaseDate ?? position.createdAt).getTime()
    if (boughtMs >= startMs) {
      // Im Zeitraum gekauft: Maßstab ist der bezahlte Preis, nicht der Kurs vor dem Kauf.
      if (v.gainLossEur === null) continue
      base += v.valueEur - v.gainLossEur
      gain += v.gainLossEur
      continue
    }
    const before = priceEurOn(position.identifier, startDay)
    if (before === null || before <= 0 || v.priceEur === null || v.priceEur <= 0) continue
    // Über das Kursverhältnis statt Stückzahl mal Kurs: bei Rohstoffen sind Kurs- und
    // Mengeneinheit verschieden (Unze vs. Gramm).
    const startValue = v.valueEur * (before / v.priceEur)
    base += startValue
    gain += v.valueEur - startValue
  }

  return base > 0 ? (gain / base) * 100 : null
}
