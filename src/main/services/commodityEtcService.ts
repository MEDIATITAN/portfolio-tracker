import { getDb } from '../db'
import * as settingsRepo from '../db/settingsRepo'
import { isCommodityEtc } from '../../shared/commodityEtc'
import type { NewPosition } from '../../shared/types'

/** Ein als Aktie/ETF eingetragenes Rohstoff-Papier (ETC) gleich unter Rohstoffe einordnen. */
export function classifyNewPosition<T extends Pick<NewPosition, 'assetClass' | 'subType' | 'name'>>(
  input: T
): T {
  if (input.assetClass !== 'STOCK_ETF' || input.subType === 'BOND') return input
  return isCommodityEtc(input.name) ? { ...input, assetClass: 'COMMODITY' } : input
}

const MIGRATION_KEY = 'migration_commodity_etc_v1'

/**
 * Bestehende ETCs einmalig zu den Rohstoffen verschieben. Nur einmal je Profil, damit eine
 * Position, die jemand danach bewusst zurück zu den Aktien stellt, dort auch bleibt.
 */
export function migrateCommodityEtcs(): number {
  if (settingsRepo.getRawSetting(MIGRATION_KEY) !== null) return 0
  const db = getDb()
  const rows = db
    .prepare(
      "SELECT id, name FROM positions WHERE asset_class = 'STOCK_ETF' AND (sub_type IS NULL OR sub_type <> 'BOND')"
    )
    .all() as unknown as { id: number; name: string }[]
  const update = db.prepare(
    "UPDATE positions SET asset_class = 'COMMODITY', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
  )
  let moved = 0
  for (const row of rows) {
    if (!isCommodityEtc(row.name)) continue
    update.run(row.id)
    moved++
  }
  settingsRepo.setRawSetting(MIGRATION_KEY, new Date().toISOString())
  return moved
}
