import { handle } from './handle'
import * as simulationRepo from '../db/simulationRepo'
import type { NewSimulationScenario, SimulationScenarioUpdate } from '../../shared/simulation'

function assertValidScenario(input: NewSimulationScenario): void {
  if (!input || typeof input.name !== 'string' || !input.name.trim()) {
    throw new Error('Das Szenario braucht einen Namen.')
  }
}

export function registerSimulationHandlers(): void {
  handle('simulation:scenarios:list', () => simulationRepo.listScenarios())

  handle('simulation:scenarios:create', (_event, input: NewSimulationScenario) => {
    assertValidScenario(input)
    return simulationRepo.createScenario(input)
  })

  handle('simulation:scenarios:update', (_event, input: SimulationScenarioUpdate) => {
    assertValidScenario(input)
    return simulationRepo.updateScenario(input)
  })

  handle('simulation:scenarios:delete', (_event, id: number) => simulationRepo.deleteScenario(id))
}
