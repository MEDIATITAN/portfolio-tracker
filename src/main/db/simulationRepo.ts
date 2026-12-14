import { getDb } from './index'
import {
  sanitizeAdjustments,
  type NewSimulationScenario,
  type SimulationScenario,
  type SimulationScenarioUpdate
} from '../../shared/simulation'

interface Row {
  id: number
  name: string
  adjustments: string
  created_at: string
  updated_at: string
}

function parse(json: string): SimulationScenario['adjustments'] {
  try {
    return sanitizeAdjustments(JSON.parse(json))
  } catch {
    return {}
  }
}

function rowToScenario(row: Row): SimulationScenario {
  return {
    id: row.id,
    name: row.name,
    adjustments: parse(row.adjustments),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function listScenarios(): SimulationScenario[] {
  const rows = getDb()
    .prepare('SELECT * FROM simulation_scenarios ORDER BY id')
    .all() as unknown as Row[]
  return rows.map(rowToScenario)
}

export function getScenarioById(id: number): SimulationScenario {
  const row = getDb()
    .prepare('SELECT * FROM simulation_scenarios WHERE id = ?')
    .get(id) as unknown as Row | undefined
  if (!row) throw new Error(`Szenario ${id} nicht gefunden`)
  return rowToScenario(row)
}

export function createScenario(input: NewSimulationScenario): SimulationScenario {
  const result = getDb()
    .prepare('INSERT INTO simulation_scenarios (name, adjustments) VALUES (?, ?)')
    .run(input.name.trim(), JSON.stringify(sanitizeAdjustments(input.adjustments)))
  return getScenarioById(Number(result.lastInsertRowid))
}

export function updateScenario(input: SimulationScenarioUpdate): SimulationScenario {
  getScenarioById(input.id) // wirft, wenn es das Szenario nicht mehr gibt
  getDb()
    .prepare(
      `UPDATE simulation_scenarios
         SET name = ?, adjustments = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?`
    )
    .run(input.name.trim(), JSON.stringify(sanitizeAdjustments(input.adjustments)), input.id)
  return getScenarioById(input.id)
}

export function deleteScenario(id: number): void {
  getDb().prepare('DELETE FROM simulation_scenarios WHERE id = ?').run(id)
}
