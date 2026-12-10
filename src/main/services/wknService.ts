import { resolveToTicker, yahooSymbolFor, type OpenFigiEntry } from './openFigiService'
import * as yahooService from './yahooService'
import * as onvistaService from './onvistaService'
import * as fxRepo from '../db/fxRepo'
import type { AssetClass, SymbolSearchResult } from '../../shared/types'

const WKN_PATTERN = /^[A-Z0-9]{6}$/i

/** WKNs sind immer genau 6 alphanumerische Zeichen - erst dann lohnt sich der Umweg über OpenFIGI. */
export function looksLikeWkn(query: string): boolean {
  return WKN_PATTERN.test(query.trim())
}

export async function resolveWknToTicker(wkn: string): Promise<OpenFigiEntry | null> {
  return resolveToTicker('ID_WERTPAPIER', wkn)
}

/**
 * Sucht einen per OpenFIGI aufgelösten Wert bei Yahoo. Zuerst das eindeutige Kürzel aus Ticker und
 * Börsenplatz, dann der Ticker - aber nur Treffer, die wirklich so heißen: Yahoo sucht unscharf,
 * "CDR" (CD Projekt, WKN 534356) liefert sonst kanadische Depositary Receipts wie NVDA.TO. Zuletzt
 * der Firmenname.
 */
export async function searchResolved(
  match: OpenFigiEntry,
  assetClass: AssetClass
): Promise<SymbolSearchResult[]> {
  const exact = yahooSymbolFor(match)
  if (exact) {
    const hits = (await yahooService.searchSymbols(exact, assetClass)).filter(
      (r) => r.symbol.toUpperCase() === exact.toUpperCase()
    )
    if (hits.length > 0) return hits
  }
  const ticker = match.ticker.toUpperCase()
  const byTicker = (await yahooService.searchSymbols(match.ticker, assetClass)).filter(
    (r) => r.symbol === ticker || r.symbol.startsWith(ticker + '.')
  )
  if (byTicker.length > 0) return byTicker
  return yahooService.searchSymbols(match.name, assetClass)
}

/**
 * Sucht einen Wert über seine WKN. Zuerst über die ISIN (WKN -> ISIN bei onvista -> Yahoo): das
 * ist eindeutig und findet auch Zertifikate und ETPs, die OpenFIGI nur unter Kürzeln kennt, mit
 * denen Yahoo nichts anfangen kann. Erst wenn das nichts liefert, der Weg über OpenFIGI.
 */
export async function searchByWkn(
  wkn: string,
  assetClass: AssetClass
): Promise<SymbolSearchResult[]> {
  const isin = await onvistaService.isinForWkn(wkn).catch(() => null)
  if (isin) {
    const hits = await yahooService.searchSymbols(isin, assetClass)
    if (hits.length > 0) return preferLiveListing(hits, assetClass)
  }
  const resolved = await resolveWknToTicker(wkn)
  const hits = resolved ? await searchResolved(resolved, assetClass) : []
  return hits.length > 0 ? preferLiveListing(hits, assetClass) : hits
}

/** Börsenplätze, an denen ein Papier zusätzlich gesucht wird, wenn sein Heimatplatz ruht. */
const EXTRA_SUFFIXES = ['.DE', '.F', '.PA', '.AS', '.MI']
/** Ein Platz gilt als gehandelt, wenn sein letzter Kurs höchstens so viel älter ist als der jüngste. */
const LIVE_WINDOW_MS = 6 * 60 * 60 * 1000
/** Zwei Notierungen gehören zum selben Papier, wenn ihre Kurse in Euro so nah beieinander liegen. */
const SAME_PAPER_TOLERANCE = 0.05

/**
 * Viele ETPs und Zertifikate notieren an mehreren Börsen, über die ISIN findet Yahoo aber oft nur
 * den Heimatplatz - beim 21Shares Cardano die Schweizer Börse, an der tagelang kein Umsatz
 * stattfindet: sein Kurs war dort zwei Tage alt, in Paris vom selben Morgen.
 *
 * Deshalb: Wird am gefundenen Platz gerade gehandelt, bleibt er vorn (CD Projekt bleibt in
 * Warschau). Ruht er, kommen dieselben Kürzel an den großen Euro-Börsen und Namensgleiche in
 * Frage - aber nur, wenn ihr Kurs in Euro auf wenige Prozent zum gefundenen passt. Namen allein
 * reichen nicht: unter "21Shares Cardano" führt Yahoo mehrere verschiedene Produkte.
 */
async function preferLiveListing(
  hits: SymbolSearchResult[],
  assetClass: AssetClass
): Promise<SymbolSearchResult[]> {
  const first = hits[0]
  const root = first.identifier.split('.')[0]
  const byName = await yahooService.searchSymbols(first.name, assetClass).catch(() => [])
  const candidateIds = [
    ...new Set([
      ...hits.map((h) => h.identifier),
      ...EXTRA_SUFFIXES.map((suffix) => root + suffix),
      ...byName
        .filter((r) => r.name.toLowerCase() === first.name.toLowerCase())
        .map((r) => r.identifier)
    ])
  ]
  const quotes = await yahooService.getQuotes(candidateIds).catch(() => [])
  const reference = quotes.find((q) => q.identifier === first.identifier)
  if (!reference || reference.marketTime === null) return hits

  const rates = fxRepo.listFxRates()
  const inEur = (price: number, currency: string): number | null => {
    if (currency === 'EUR') return price
    const rate = rates.find((r) => r.base === 'EUR' && r.quote === currency)?.rate
    return rate ? price / rate : null
  }
  const referenceEur = inEur(reference.price, reference.currency)
  if (referenceEur === null) return hits

  const samePaper = quotes.filter((q) => {
    if (q.marketTime === null) return false
    const eur = inEur(q.price, q.currency)
    return eur !== null && Math.abs(eur / referenceEur - 1) <= SAME_PAPER_TOLERANCE
  })
  const newest = Math.max(...samePaper.map((q) => q.marketTime as number))
  if (reference.marketTime >= newest - LIVE_WINDOW_MS) return hits

  const live = samePaper
    .filter((q) => (q.marketTime as number) >= newest - LIVE_WINDOW_MS)
    .sort(
      (a, b) =>
        Number(b.currency === 'EUR') - Number(a.currency === 'EUR') ||
        (b.marketTime as number) - (a.marketTime as number)
    )
  const best = live[0]
  if (!best) return hits
  const bestHit: SymbolSearchResult = hits.find((h) => h.identifier === best.identifier) ??
    byName.find((r) => r.identifier === best.identifier) ?? {
      ...first,
      identifier: best.identifier,
      symbol: best.identifier
    }
  return [bestHit, ...hits.filter((h) => h.identifier !== best.identifier)]
}
