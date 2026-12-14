import { useMemo, useState } from 'react'
import { computeAllPositionValues } from '@shared/valueCalc'
import { DISPLAY_CLASS_ORDER, type DisplayClass } from '@shared/displayClass'
import {
  simulate,
  weights,
  type SimulationAdjustments,
  type SimulationMode,
  type SimulationScenario
} from '@shared/simulation'
import { ASSET_CLASS_LABELS, formatEur, formatPercent, formatShare } from '../lib/format'
import {
  useCreateScenario,
  useDeleteScenario,
  useFxRates,
  usePositions,
  usePriceCache,
  useSimulationScenarios,
  useUpdateScenario
} from '../lib/queries'
import { inputClass } from '../components/positions/formStyles'

/** Eingabe je Position, als Text: so bleiben halbe Eingaben wie "-" oder "1," beim Tippen stehen. */
type Draft = Record<string, { mode: SimulationMode; text: string }>

const cardClass =
  'rounded-lg border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900'

/**
 * Deutsche Zahleneingabe lesen: "1,5" und "150.000" wie gemeint, "1.5" ebenfalls als 1,5.
 * Ein Punkt gilt nur dann als Tausendertrenner, wenn danach genau Dreiergruppen folgen.
 */
function parseNumber(text: string): number | null {
  let t = text.trim().replace(/\s/g, '').replace('%', '').replace('€', '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function formatInput(value: number): string {
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 8, useGrouping: false }).format(
    value
  )
}

/** Kurse kleiner Coins (z.B. 0,00001 €) brauchen mehr Stellen als zwei. */
function formatPrice(value: number | null): string {
  if (value === null) return '–'
  if (Math.abs(value) >= 1) return formatEur(value)
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    maximumSignificantDigits: 4
  }).format(value)
}

function draftFromAdjustments(adjustments: SimulationAdjustments): Draft {
  const draft: Draft = {}
  for (const [id, a] of Object.entries(adjustments)) {
    draft[id] = { mode: a.mode, text: formatInput(a.value) }
  }
  return draft
}

function adjustmentsFromDraft(draft: Draft): SimulationAdjustments {
  const out: SimulationAdjustments = {}
  for (const [id, d] of Object.entries(draft)) {
    const value = parseNumber(d.text)
    if (value === null) continue
    if (d.mode === 'PRICE' && value < 0) continue
    if (d.mode === 'PERCENT' && value < -100) continue
    out[id] = { mode: d.mode, value }
  }
  return out
}

function sameAdjustments(a: SimulationAdjustments, b: SimulationAdjustments): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (a[k]?.mode !== b[k]?.mode || a[k]?.value !== b[k]?.value) return false
  }
  return true
}

function changeClass(value: number): string {
  if (Math.abs(value) < 1e-9) return 'text-slate-900 dark:text-slate-100'
  return value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
}

function SummaryCard({
  label,
  value,
  sub,
  valueClass
}: {
  label: string
  value: string
  sub?: string
  valueClass?: string
}): React.JSX.Element {
  return (
    <div className={`flex-1 ${cardClass}`}>
      <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`text-2xl font-bold ${valueClass ?? 'text-slate-900 dark:text-slate-100'}`}>
        {value}
      </p>
      {sub && <p className={`mt-1 text-sm ${valueClass ?? 'text-slate-500'}`}>{sub}</p>}
    </div>
  )
}

function ModeToggle({
  mode,
  onChange
}: {
  mode: SimulationMode
  onChange: (mode: SimulationMode) => void
}): React.JSX.Element {
  const btn = (m: SimulationMode, label: string, title: string): React.JSX.Element => (
    <button
      type="button"
      title={title}
      onClick={() => onChange(m)}
      className={`w-7 py-1 text-xs font-semibold ${
        mode === m
          ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
          : 'bg-white text-slate-500 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
      }`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex shrink-0 overflow-hidden rounded border border-slate-300 dark:border-slate-600">
      {btn('PRICE', '€', 'Zielkurs in Euro')}
      {btn('PERCENT', '%', 'Veränderung in Prozent')}
    </div>
  )
}

/** Zwei Balken je Zeile: heute (grau) und simuliert (blau). */
function WeightBars({
  title,
  rows
}: {
  title: string
  rows: { key: string; label: string; share: number; simShare: number }[]
}): React.JSX.Element {
  const max = Math.max(0.0001, ...rows.flatMap((r) => [r.share, r.simShare]))
  return (
    <div className={cardClass}>
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">{title}</h3>
        <span className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded-sm bg-slate-300 dark:bg-slate-600" />
            heute
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded-sm bg-blue-500" />
            simuliert
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-3">
        {rows.map((r) => {
          const diff = (r.simShare - r.share) * 100
          return (
            <div key={r.key} className="text-sm">
              <div className="mb-1 flex justify-between gap-3">
                <span className="truncate text-slate-700 dark:text-slate-300">{r.label}</span>
                <span className="shrink-0 whitespace-nowrap text-slate-500 dark:text-slate-400">
                  {formatShare(r.share)} →{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatShare(r.simShare)}
                  </span>
                  {Math.abs(diff) >= 0.05 && (
                    <span className={`ml-1 text-xs ${changeClass(diff)}`}>
                      ({diff > 0 ? '+' : ''}
                      {new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(
                        diff
                      )}{' '}
                      Pkt.)
                    </span>
                  )}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <div className="h-1.5 rounded bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-1.5 rounded bg-slate-300 dark:bg-slate-600"
                    style={{ width: `${(r.share / max) * 100}%` }}
                  />
                </div>
                <div className="h-1.5 rounded bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-1.5 rounded bg-blue-500"
                    style={{ width: `${(r.simShare / max) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function SimulationPage(): React.JSX.Element {
  const { data: positions } = usePositions()
  const { data: priceCache } = usePriceCache()
  const { data: fxRates } = useFxRates()
  const { data: scenarios } = useSimulationScenarios()
  const createScenario = useCreateScenario()
  const updateScenario = useUpdateScenario()
  const deleteScenario = useDeleteScenario()

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [draft, setDraft] = useState<Draft>({})
  const [bulkClass, setBulkClass] = useState<DisplayClass>('CRYPTO')
  const [bulkText, setBulkText] = useState('')

  const values = useMemo(
    () => computeAllPositionValues(positions ?? [], priceCache ?? [], fxRates ?? []),
    [positions, priceCache, fxRates]
  )
  const adjustments = useMemo(() => adjustmentsFromDraft(draft), [draft])
  const result = useMemo(() => simulate(values, adjustments), [values, adjustments])
  const classWeights = weights(result, (r) => ({ key: r.cls, label: ASSET_CLASS_LABELS[r.cls] }))
  const positionWeights = new Map(
    weights(result, (r) => ({ key: String(r.position.id), label: r.position.name })).map((w) => [
      w.key,
      w
    ])
  )

  const selected: SimulationScenario | null =
    (scenarios ?? []).find((s) => s.id === selectedId) ?? null
  const dirty = selected
    ? name.trim() !== selected.name || !sameAdjustments(adjustments, selected.adjustments)
    : Object.keys(adjustments).length > 0
  const saving = createScenario.isPending || updateScenario.isPending

  const diffEur = result.simTotalEur - result.totalEur
  const diffPct = result.totalEur > 0 ? (diffEur / result.totalEur) * 100 : null
  const classesPresent = DISPLAY_CLASS_ORDER.filter(
    (c) => c !== 'CASH_OTHER' && result.rows.some((r) => r.cls === c)
  )

  function loadScenario(id: number | null): void {
    const s = (scenarios ?? []).find((x) => x.id === id) ?? null
    setSelectedId(s ? s.id : null)
    setName(s ? s.name : '')
    setDraft(s ? draftFromAdjustments(s.adjustments) : {})
  }

  function setRow(id: number, patch: Partial<{ mode: SimulationMode; text: string }>): void {
    setDraft((prev) => {
      const current = prev[String(id)] ?? { mode: 'PRICE' as SimulationMode, text: '' }
      return { ...prev, [String(id)]: { ...current, ...patch } }
    })
  }

  function switchMode(id: number, mode: SimulationMode, priceEur: number | null): void {
    // Beim Umschalten die bisherige Angabe umrechnen, damit das Ergebnis gleich bleibt.
    const current = draft[String(id)]
    const value = current ? parseNumber(current.text) : null
    if (!current || value === null || current.mode === mode || !priceEur || priceEur <= 0) {
      setRow(id, { mode })
      return
    }
    const next = mode === 'PERCENT' ? (value / priceEur - 1) * 100 : priceEur * (1 + value / 100)
    setRow(id, { mode, text: formatInput(Number(next.toPrecision(6))) })
  }

  function applyBulk(): void {
    const value = parseNumber(bulkText)
    if (value === null || value < -100) return
    setDraft((prev) => {
      const next = { ...prev }
      for (const r of result.rows) {
        if (r.cls !== bulkClass) continue
        next[String(r.position.id)] = { mode: 'PERCENT', text: formatInput(value) }
      }
      return next
    })
  }

  async function save(): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) return
    if (selected) {
      await updateScenario.mutateAsync({ id: selected.id, name: trimmed, adjustments })
    } else {
      const created = await createScenario.mutateAsync({ name: trimmed, adjustments })
      setSelectedId(created.id)
    }
  }

  async function remove(): Promise<void> {
    if (!selected) return
    if (!window.confirm(`Szenario „${selected.name}“ löschen?`)) return
    await deleteScenario.mutateAsync(selected.id)
    loadScenario(null)
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Simulation</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Trag bei deinen Assets einen Zielkurs oder eine Veränderung ein und sieh, wie sich
          Vermögen und Gewichtung verschieben. Dein echtes Depot bleibt unverändert.
        </p>
      </header>

      <div className={`flex flex-wrap items-end gap-3 ${cardClass}`}>
        <label className="flex flex-col gap-1 text-sm text-slate-600 dark:text-slate-400">
          Szenario
          <select
            className={inputClass}
            value={selectedId ?? ''}
            onChange={(e) => loadScenario(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Neues Szenario</option>
            {(scenarios ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm text-slate-600 dark:text-slate-400">
          Name
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="z.B. Bullrun 2027"
          />
        </label>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!name.trim() || saving || (!dirty && selected !== null)}
          className="rounded bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {selected ? 'Speichern' : 'Als Szenario speichern'}
        </button>
        {selected && (
          <button
            type="button"
            onClick={() => void remove()}
            className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950"
          >
            Löschen
          </button>
        )}
        <button
          type="button"
          onClick={() => setDraft({})}
          disabled={Object.keys(draft).length === 0}
          className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          Eingaben leeren
        </button>
        {dirty && selected && (
          <span className="text-xs text-amber-600 dark:text-amber-400">
            Ungespeicherte Änderungen
          </span>
        )}
      </div>

      <div className="flex flex-col gap-4 md:flex-row">
        <SummaryCard label="Vermögen heute" value={formatEur(result.totalEur)} />
        <SummaryCard label="Vermögen simuliert" value={formatEur(result.simTotalEur)} />
        <SummaryCard
          label="Veränderung"
          value={`${diffEur > 0 ? '+' : ''}${formatEur(diffEur)}`}
          sub={formatPercent(diffPct)}
          valueClass={changeClass(diffEur)}
        />
      </div>

      <div className={cardClass}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            Kurse anpassen
          </h3>
          {classesPresent.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
              <span>Ganze Klasse:</span>
              <select
                className={inputClass}
                value={bulkClass}
                onChange={(e) => setBulkClass(e.target.value as DisplayClass)}
              >
                {classesPresent.map((c) => (
                  <option key={c} value={c}>
                    {ASSET_CLASS_LABELS[c]}
                  </option>
                ))}
              </select>
              <input
                className={`${inputClass} w-20 text-right`}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyBulk()}
                placeholder="-30"
              />
              <span>%</span>
              <button
                type="button"
                onClick={applyBulk}
                className="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800"
              >
                Anwenden
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <th className="py-2 pr-3 font-medium">Position</th>
                <th className="py-2 pr-3 text-right font-medium">Kurs heute</th>
                <th className="py-2 pr-3 font-medium">Zielkurs / Veränderung</th>
                <th className="py-2 pr-3 text-right font-medium">Kurs simuliert</th>
                <th className="py-2 pr-3 text-right font-medium">Wert heute</th>
                <th className="py-2 pr-3 text-right font-medium">Wert simuliert</th>
                <th className="py-2 text-right font-medium">Anteil</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r) => {
                const id = r.position.id
                const d = draft[String(id)]
                const mode = d?.mode ?? 'PRICE'
                const invalid = d && d.text.trim() !== '' && !adjustments[String(id)]
                const w = positionWeights.get(String(id))
                const rowDiff = r.simValueEur - r.valueEur
                return (
                  <tr
                    key={id}
                    className="border-b border-slate-100 last:border-0 dark:border-slate-800"
                  >
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {r.position.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {ASSET_CLASS_LABELS[r.cls]}
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {formatPrice(r.priceEur)}
                    </td>
                    <td className="py-2 pr-3">
                      {r.priceEur === null ? (
                        <span className="text-xs text-slate-400">bleibt gleich</span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <ModeToggle mode={mode} onChange={(m) => switchMode(id, m, r.priceEur)} />
                          <input
                            className={`${inputClass} w-28 text-right ${
                              invalid ? 'border-red-400 dark:border-red-500' : ''
                            }`}
                            value={d?.text ?? ''}
                            onChange={(e) => setRow(id, { mode, text: e.target.value })}
                            placeholder={
                              mode === 'PRICE'
                                ? formatInput(Number(r.priceEur.toPrecision(4)))
                                : '0'
                            }
                          />
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-2 pr-3 text-right whitespace-nowrap ${
                        r.adjustment
                          ? 'font-medium text-slate-900 dark:text-slate-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {formatPrice(r.simPriceEur)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {formatEur(r.valueEur)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {formatEur(r.simValueEur)}
                      </div>
                      {Math.abs(rowDiff) >= 0.005 && (
                        <div className={`text-xs ${changeClass(rowDiff)}`}>
                          {rowDiff > 0 ? '+' : ''}
                          {formatEur(rowDiff)}
                        </div>
                      )}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {w ? (
                        <>
                          {formatShare(w.share)} →{' '}
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {formatShare(w.simShare)}
                          </span>
                        </>
                      ) : (
                        '–'
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {result.withoutPrice.length > 0 && (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            Ohne Kurs, daher nicht berücksichtigt:{' '}
            {result.withoutPrice.map((p) => p.name).join(', ')}
          </p>
        )}
      </div>

      <WeightBars title="Gewichtung nach Anlageklasse" rows={classWeights} />
      <WeightBars
        title="Gewichtung nach Position (Top 10 simuliert)"
        rows={[...positionWeights.values()].sort((a, b) => b.simShare - a.simShare).slice(0, 10)}
      />
    </div>
  )
}
