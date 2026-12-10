import YahooFinanceImport from 'yahoo-finance2'
import type { AssetClass, SecurityType, SymbolSearchResult } from '../../shared/types'

// yahoo-finance2's default export is a class: instance methods (quote/search/...) only work on
// `new YahooFinance()`. With the package externalized for main (see electron.vite.config.ts),
// the CJS require() returns the raw `{ default: YahooFinance }` exports object instead of the
// class itself in this esbuild/electron-vite setup - unwrap it defensively either way.
type YahooFinanceCtor = typeof YahooFinanceImport
const YahooFinanceClass: YahooFinanceCtor =
  typeof YahooFinanceImport === 'function'
    ? YahooFinanceImport
    : (YahooFinanceImport as unknown as { default: YahooFinanceCtor }).default

const yahooFinance = new YahooFinanceClass({ suppressNotices: ['yahooSurvey'] })

export interface YahooQuote {
  identifier: string
  price: number
  currency: string
  /** Zeitpunkt des letzten Kurses in ms - zeigt, ob an diesem Börsenplatz gerade gehandelt wird. */
  marketTime: number | null
}

/** Ein Batch-Call für alle Aktien/ETF/Rohstoff-Identifier gleichzeitig, statt einer Schleife. */
export async function getQuotes(identifiers: string[]): Promise<YahooQuote[]> {
  if (identifiers.length === 0) return []
  const quotes = await yahooFinance.quote(identifiers)
  const out: YahooQuote[] = []
  for (const q of quotes) {
    if (typeof q.regularMarketPrice === 'number' && q.currency) {
      const time = q.regularMarketTime as unknown
      out.push({
        identifier: q.symbol,
        price: q.regularMarketPrice,
        currency: q.currency,
        marketTime: time instanceof Date ? time.getTime() : null
      })
    }
  }
  return out
}

const RELEVANT_QUOTE_TYPES: Record<AssetClass, string[]> = {
  STOCK_ETF: ['EQUITY', 'ETF'],
  COMMODITY: ['FUTURE'],
  CRYPTO: [],
  CASH_OTHER: []
}

function toSecurityType(quoteType: string): SecurityType | null {
  if (quoteType === 'ETF') return 'ETF'
  if (quoteType === 'EQUITY') return 'STOCK'
  return null
}

export async function searchSymbols(
  query: string,
  assetClass: AssetClass
): Promise<SymbolSearchResult[]> {
  const trimmed = query.trim()
  const wantedTypes = RELEVANT_QUOTE_TYPES[assetClass]
  if (!trimmed || wantedTypes.length === 0) return []

  const result = await yahooFinance.search(trimmed, { quotesCount: 8, newsCount: 0 })
  const out: SymbolSearchResult[] = []
  for (const q of result.quotes) {
    if (q.isYahooFinance !== true) continue
    if (!wantedTypes.includes(q.quoteType)) continue
    out.push({
      identifier: q.symbol,
      symbol: q.symbol,
      name: q.longname ?? q.shortname ?? q.symbol,
      exchange: q.exchange ?? null,
      securityType: toSecurityType(q.quoteType),
      currency: null,
      sector: q.sector ?? null,
      region: null
    })
  }
  return out
}

export interface HistoricalPricePoint {
  date: string
  price: number
  currency: string
}

/** Tageskurse von fromDate bis heute. Wird nur beim Anlegen/Bearbeiten einer Position aufgerufen,
 *  nicht bei jedem Refresh - das ist ein größerer Abruf als ein normaler Kursabruf. */
export async function getHistoricalPrices(
  identifier: string,
  fromDate: string
): Promise<HistoricalPricePoint[]> {
  const result = await yahooFinance.chart(identifier, { period1: fromDate, interval: '1d' })
  const currency = result.meta.currency
  const out: HistoricalPricePoint[] = []
  for (const q of result.quotes) {
    // Der letzte Punkt (heute, während die Börse noch offen ist) hat oft noch keinen close-Kurs.
    if (typeof q.close !== 'number') continue
    out.push({ date: q.date.toISOString().slice(0, 10), price: q.close, currency })
  }
  return out
}

/**
 * Tageskurse INKLUSIVE wiederangelegter Ausschüttungen (Total Return), für die Vergleichsmaßstäbe
 * des Analyse-Bereichs.
 *
 * Bewusst getrennt von getHistoricalPrices(): dort ist der reine Kurs richtig, weil er mit der
 * Stückzahl im Depot multipliziert wird und Dividenden dort als eigene Buchung auftauchen. Für
 * einen Vergleichsmaßstab dagegen wäre der reine Kurs grob falsch - nachgemessen steht AGG von
 * 2020-01-02 bis heute beim Kurs bei -14,6 %, ausschüttungsbereinigt bei +4,0 %. Ein 60/40-Modell
 * mit reinen Kursen würde seinen Anleihenteil also um rund 19 Prozentpunkte zu schlecht ausweisen.
 *
 * Aus demselben Grund ist ^GSPC als S&P-500-Reihe ungeeignet: der Index enthält keine Dividenden,
 * dort ist adjclose identisch mit close. Für den S&P 500 wird deshalb SPY verwendet.
 */
export async function getAdjustedHistory(
  identifier: string,
  fromDate: string
): Promise<HistoricalPricePoint[]> {
  const result = await yahooFinance.chart(identifier, { period1: fromDate, interval: '1d' })
  const currency = result.meta.currency
  const out: HistoricalPricePoint[] = []
  for (const q of result.quotes) {
    const price = typeof q.adjclose === 'number' ? q.adjclose : q.close
    if (typeof price !== 'number') continue
    out.push({ date: q.date.toISOString().slice(0, 10), price, currency })
  }
  return out
}

/**
 * Stundenkurse ab `fromMs`.
 *
 * Yahoo liefert Intraday-Punkte NUR während der Börsenzeiten - nachts und am Wochenende gibt es
 * schlicht keine, weil dort nicht gehandelt wird. Das ist keine Lücke in den Daten, sondern der
 * Zustand selbst: der Wert einer Aktie bewegt sich in dieser Zeit nicht.
 */
export async function getIntradayPrices(
  identifier: string,
  fromMs: number
): Promise<{ ts: string; price: number; currency: string }[]> {
  const result = await yahooFinance.chart(identifier, {
    period1: new Date(fromMs),
    interval: '1h'
  })
  const currency = result.meta.currency
  const out: { ts: string; price: number; currency: string }[] = []
  for (const q of result.quotes) {
    if (typeof q.close !== 'number' || !currency) continue
    out.push({ ts: q.date.toISOString(), price: q.close, currency })
  }
  return out
}

export interface TopHoldings {
  /** Sektorgewichte des Fonds, 0..1, summieren auf ~1 (vollständige Angabe von Yahoo). */
  sectorWeightings: { sector: string; weight: number }[]
  /** Nur die größten Einzelpositionen (Yahoo liefert i.d.R. 10) - deckt NICHT den ganzen Fonds ab. */
  holdings: { symbol: string; weight: number }[]
  /** Anteil Anleihen bzw. Aktien am Fondsvermögen, 0..1. Trennt Anleihen- von Aktienfonds:
   *  nachgemessen liegt bondPosition bei Anleihen-ETFs bei ~1,0 und bei Aktien-ETFs bei 0. */
  bondPosition: number
  stockPosition: number
}

/** Fondszusammensetzung; null wenn das Papier kein Fonds ist (z.B. Einzelaktie oder physischer ETC). */
export async function getTopHoldings(identifier: string): Promise<TopHoldings | null> {
  try {
    const summary = await yahooFinance.quoteSummary(identifier, { modules: ['topHoldings'] })
    const th = summary.topHoldings
    if (!th) return null

    // sectorWeightings kommt als Array einzelner Objekte mit je EINEM Schlüssel: [{technology: 0.37}, ...]
    const sectorWeightings: { sector: string; weight: number }[] = []
    for (const entry of th.sectorWeightings ?? []) {
      for (const [sector, weight] of Object.entries(entry as Record<string, number>)) {
        if (typeof weight === 'number') sectorWeightings.push({ sector, weight })
      }
    }

    const holdings: { symbol: string; weight: number }[] = []
    for (const h of th.holdings ?? []) {
      if (h.symbol && typeof h.holdingPercent === 'number')
        holdings.push({ symbol: h.symbol, weight: h.holdingPercent })
    }

    const asNumber = (v: unknown): number => (typeof v === 'number' ? v : 0)
    const bondPosition = asNumber((th as { bondPosition?: unknown }).bondPosition)
    const stockPosition = asNumber((th as { stockPosition?: unknown }).stockPosition)

    // Reine Anleihenfonds liefern keine Sektorgewichte und keine Einzelpositionen - ohne die
    // Bestandsanteile wären sie hier fälschlich als "kein Fonds" durchgefallen.
    if (sectorWeightings.length === 0 && holdings.length === 0 && bondPosition === 0) return null
    return { sectorWeightings, holdings, bondPosition, stockPosition }
  } catch {
    return null
  }
}

/** Zusätzlicher Call NUR beim Auswählen eines Suchergebnisses (nicht bei jedem Tastendruck) - liefert Sektor/Land. */
export async function getAssetProfile(
  identifier: string
): Promise<{ sector: string | null; region: string | null }> {
  try {
    const summary = await yahooFinance.quoteSummary(identifier, { modules: ['assetProfile'] })
    return {
      sector: summary.assetProfile?.sector ?? null,
      region: summary.assetProfile?.country ?? null
    }
  } catch {
    return { sector: null, region: null }
  }
}
