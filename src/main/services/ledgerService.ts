import * as positionsRepo from '../db/positionsRepo'
import * as historicalRepo from '../db/historicalRepo'
import * as fxRepo from '../db/fxRepo'
import * as transactionsRepo from '../db/transactionsRepo'
import type { Position } from '../../shared/types'

/**
 * Berechnet Bestand + Durchschnitts-Einstandspreis einer Position aus ihrem Transaktions-Ledger
 * per FIFO (first in, first out): Käufe bilden Lots, Verkäufe verbrauchen die ältesten Lots
 * zuerst. Übrig bleibt der tatsächlich noch gehaltene Bestand mit dem Einstandspreis genau dieser
 * verbleibenden Lots - nicht einfach der Durchschnitt aller Käufe, das würde bei Teilverkäufen den
 * Einstandspreis verfälschen. Schreibt das Ergebnis in positions.quantity/avg_cost_basis (Cache,
 * nicht bei jedem Lesezugriff neu berechnet - siehe csvImportService.ts, wo das nach jedem Import
 * aufgerufen wird).
 */
export function recomputePosition(positionId: number): void {
  const transactions = transactionsRepo.listTransactionsByPosition(positionId)
  if (transactions.length === 0) return

  const lots: { quantity: number; price: number }[] = []
  for (const t of transactions) {
    if (t.type === 'BUY') {
      lots.push({ quantity: t.quantity, price: t.price })
      continue
    }
    let remaining = t.quantity
    while (remaining > 1e-9 && lots.length > 0) {
      const lot = lots[0]
      const consumed = Math.min(lot.quantity, remaining)
      lot.quantity -= consumed
      remaining -= consumed
      if (lot.quantity <= 1e-9) lots.shift()
    }
  }

  const currentQuantity = lots.reduce((sum, lot) => sum + lot.quantity, 0)
  const totalCost = lots.reduce((sum, lot) => sum + lot.quantity * lot.price, 0)
  const avgCostBasis = currentQuantity > 1e-9 ? totalCost / currentQuantity : null

  positionsRepo.updatePosition({ id: positionId, quantity: currentQuantity, avgCostBasis })
}

/**
 * Löscht eine einzelne Buchung und rechnet die Position danach neu.
 *
 * War es die LETZTE Buchung, bleiben Bestand und Einstandspreis stehen, wie sie zuletzt
 * berechnet wurden: die Position fällt damit in den manuellen Modus zurück (siehe
 * Position.hasTransactions) und ist wieder von Hand editierbar. Sie auf null zu setzen wäre
 * die schlechtere Wahl - man löscht eine fehlerhafte Buchung, um sie zu ersetzen, nicht um
 * den Bestand zu verlieren.
 */
export function deleteTransaction(id: number): void {
  const positionId = transactionsRepo.deleteTransaction(id)
  if (positionId === null) return
  recomputePosition(positionId)
}

/**
 * Schlüssel, unter dem zwei Positionen als derselbe Vermögenswert gelten - oder null, wenn sich das
 * nicht sicher entscheiden lässt und deshalb nichts zusammengeführt wird.
 *
 * Wertpapiere: die ISIN, die ist je Papier eindeutig; ohne ISIN das exakte Kürzel samt Börsenplatz
 * (zweimal "SLI" von Hand angelegt ist derselbe Bestand). Über den Namen zu gehen wäre gefährlich -
 * "Novo Nordisk A/S" heißt bei Yahoo sowohl die dänische Aktie als auch die US-Hinterlegungsaktie,
 * die einen ganz anderen Kurs je Stück hat.
 *
 * Krypto: die Kennung - CoinGecko-ID oder, bei einem ETP, das Börsenkürzel.
 *
 * Rohstoffe haben keine ISIN; dort ist der Schlüssel das Kürzel PLUS die Mengeneinheit. 2,5 Gramm
 * und 1 Feinunze Gold sind zwar dasselbe Metall, ihre Buchungen dürfen aber nicht in einen Topf:
 * Menge und Preis je Einheit würden sonst nicht mehr zusammenpassen. Ein physisch hinterlegter
 * Gold-ETC hat ein eigenes Kürzel und bleibt dadurch ohnehin getrennt - er ist ein Wertpapier mit
 * eigenem Kurs, kein Barren.
 */
function mergeKey(p: Position): string | null {
  if (p.assetClass === 'STOCK_ETF') {
    if (p.isin) return `isin:${p.isin}`
    return p.identifier ? `symbol:${p.identifier}` : null
  }
  if (p.assetClass === 'CRYPTO') return p.identifier ? `crypto:${p.identifier}` : null
  if (p.assetClass === 'COMMODITY')
    return p.identifier ? `commodity:${p.identifier}:${p.quantityUnit ?? ''}` : null
  return null
}

/**
 * Führt Positionen zusammen, die denselben Vermögenswert meinen.
 *
 * Warum das nötig ist: Die Wertpapiersuche liefert je nach Anfrage einen anderen BÖRSENPLATZ
 * desselben Papiers - der iShares Core MSCI World kam aus einem Import als "IWDA.L" (London),
 * aus einem anderen als "IWDA.AS" (Amsterdam). Der Bestand lag danach auf zwei Positionen, obwohl
 * es dieselbe ISIN ist. Bei Rohstoffen entsteht dasselbe, wenn derselbe Bestand zweimal von Hand
 * angelegt wird.
 *
 * Positionen OHNE Buchungen werden bewusst übersprungen: ihr Bestand steht nur in der Position
 * selbst, etwa bei einem Geschenk ohne Kaufpreis. Nach dem Zusammenführen wird der Bestand aus dem
 * Ledger neu berechnet - eine buchungslose Position würde dabei ersatzlos verschwinden.
 *
 * Bestehen bleibt die Position mit den meisten Buchungen; deren Kürzel bestimmt künftig den
 * Kursabruf. Die Buchungen der anderen werden umgehängt, danach wird per FIFO neu gerechnet.
 */
/**
 * Wie viele Einheiten `to` eine Einheit `from` am Tag `date` wert war - aus den historischen
 * Wechselkursen, sonst aus den aktuellen; null, wenn keiner bekannt ist. Alle Kurse sind gegen den
 * Euro gespeichert ("so viele Dollar je Euro").
 */
function fxFactor(from: string, to: string, date: string): number | null {
  if (from === to) return 1
  const perEur = (currency: string): number | null => {
    if (currency === 'EUR') return 1
    return (
      historicalRepo.fxRateOnOrBefore('EUR', currency, date) ??
      fxRepo.listFxRates().find((r) => r.base === 'EUR' && r.quote === currency)?.rate ??
      null
    )
  }
  const fromPerEur = perEur(from)
  const toPerEur = perEur(to)
  return fromPerEur && toPerEur ? toPerEur / fromPerEur : null
}

/**
 * Rechnet die Buchungen einer Position in eine andere Währung um. Nötig vor dem Umhängen: FIFO
 * rechnet Preise ohne Blick auf die Währung zusammen - ein Bitcoin-Kauf zu 48.000 Dollar neben
 * einem zu 44.000 Euro ergäbe sonst einen Einstandspreis, der weder Dollar noch Euro ist.
 * Gibt false zurück, wenn für eine Buchung kein Wechselkurs bekannt ist; dann bleibt alles, wie es war.
 */
function convertTransactions(positionId: number, currency: string): boolean {
  const transactions = transactionsRepo.listTransactionsByPosition(positionId)
  const factors = transactions.map((t) => fxFactor(t.currency, currency, t.date))
  if (factors.some((f) => f === null)) return false
  transactions.forEach((t, i) => {
    if (t.currency !== currency)
      transactionsRepo.setTransactionPrice(t.id, t.price * factors[i]!, currency)
  })
  return true
}

export function mergeDuplicatePositions(): {
  merged: number
  removed: string[]
  /** Welche Position in welcher aufgegangen ist. */
  mergedInto: { from: number; to: number }[]
} {
  const groups = new Map<string, Position[]>()
  for (const p of positionsRepo.listPositions()) {
    if (!p.hasTransactions) continue
    const key = mergeKey(p)
    if (!key) continue
    const list = groups.get(key)
    if (list) list.push(p)
    else groups.set(key, [p])
  }

  let merged = 0
  const removed: string[] = []
  const mergedInto: { from: number; to: number }[] = []
  for (const [, group] of groups) {
    if (group.length < 2) continue
    const sorted = [...group].sort(
      (a, b) =>
        transactionsRepo.countTransactionsForPosition(b.id) -
          transactionsRepo.countTransactionsForPosition(a.id) ||
        // Bei Gleichstand bleibt die ältere - das ist die, die man kennt.
        a.id - b.id
    )
    const keep = sorted[0]
    const notes = keep.notes ? [keep.notes] : []
    let movedAny = false
    for (const drop of sorted.slice(1)) {
      if (!convertTransactions(drop.id, keep.currency)) {
        console.error(
          `Kein Wechselkurs ${drop.currency} -> ${keep.currency}: ${drop.name} bleibt getrennt`
        )
        continue
      }
      transactionsRepo.moveTransactions(drop.id, keep.id)
      movedAny = true
      mergedInto.push({ from: drop.id, to: keep.id })
      // Notiz mitnehmen, bevor die Position gelöscht wird - sonst ginge der Vermerk verloren,
      // woher ein Bestand stammt.
      if (drop.notes && !notes.includes(drop.notes)) notes.push(drop.notes)
      positionsRepo.deletePosition(drop.id)
      removed.push(`${drop.identifier ?? drop.name} -> ${keep.identifier ?? keep.name}`)
      merged++
    }
    if (!movedAny) continue
    if (notes.length > (keep.notes ? 1 : 0)) {
      positionsRepo.updatePosition({ id: keep.id, notes: notes.join(' / ') })
    }
    recomputePosition(keep.id)
  }
  return { merged, removed, mergedInto }
}

/**
 * Einmalig beim App-Start: Positionen, die schon vor Einführung des Transaktions-Ledgers manuell
 * angelegt wurden (Bestand + Einstandspreis direkt im Formular), bekommen eine einzelne
 * synthetische Eröffnungsbuchung, damit sie nahtlos ins Ledger-Modell übergehen, ohne dass
 * bestehende Daten verloren gehen. Nur für Positionen mit gesetztem avgCostBasis - sonst gäbe es
 * nichts Sinnvolles für den Buchungspreis zu erfinden, diese bleiben bis zur ersten echten
 * Transaktion im alten, manuell editierbaren Modus (siehe Position.hasTransactions).
 * Läuft bei jedem Start, ist aber danach ein no-op (Positionen mit hasTransactions werden übersprungen).
 */
export function migrateExistingPositionsToTransactions(): void {
  for (const position of positionsRepo.listPositions()) {
    if (position.assetClass === 'CASH_OTHER') continue
    if (position.hasTransactions) continue
    if (position.avgCostBasis === null || position.quantity <= 0) continue

    transactionsRepo.createTransaction({
      positionId: position.id,
      type: 'BUY',
      quantity: position.quantity,
      price: position.avgCostBasis,
      currency: position.currency,
      date: (position.purchaseDate ?? position.createdAt).slice(0, 10),
      broker: null,
      notes: 'Eröffnungsbestand (vor Einführung der Transaktionshistorie)'
    })
  }
}

/**
 * Nach dem Anlegen oder Bearbeiten: gibt es denselben Vermögenswert schon, wandert der neue Bestand
 * in die bestehende Position - wer einen zweiten Bitcoin-Kauf einträgt, will eine Bitcoin-Zeile mit
 * zwei Käufen, nicht zwei Zeilen. Gibt die Position zurück, in der der Bestand jetzt liegt.
 *
 * Damit Bestände zusammengehen können, brauchen beide Seiten Buchungen; frisch im Formular
 * angelegte Positionen bekommen ihre Eröffnungsbuchung deshalb gleich hier statt erst beim
 * nächsten Start. Eine Position ganz ohne Kaufpreis bleibt getrennt - ihr Bestand lässt sich nicht
 * als Kauf verbuchen, ohne einen Preis zu erfinden.
 */
export function absorbIntoExisting(position: Position): Position {
  const key = mergeKey(position)
  if (!key) return position
  const twins = positionsRepo
    .listPositions()
    .filter((p) => p.id !== position.id && mergeKey(p) === key)
  if (twins.length === 0) return position
  migrateExistingPositionsToTransactions()
  const { mergedInto } = mergeDuplicatePositions()
  const target = mergedInto.find((m) => m.from === position.id)?.to ?? position.id
  return positionsRepo.getPositionById(target)
}
