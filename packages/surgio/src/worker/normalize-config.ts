import { normalizeCommonConfig } from '../config-normalize.js'
import { addFlagMap } from '../utils/flag.js'
import { SurgioConfigValidator } from '../validators/index.js'

import { assertWorkerConfig } from './config.js'

import type { SurgioProjectConfig } from '../project/types.js'
import type { CommandConfigBeforeNormalize } from '../types.js'
import type { WorkerRuntimeConfig, WorkerRuntimeOptions } from './types.js'

export const normalizeWorkerConfig = (
  input: CommandConfigBeforeNormalize,
): WorkerRuntimeConfig => {
  assertWorkerConfig(input)
  const result = SurgioConfigValidator.safeParse(input)
  if (!result.success) {
    throw result.error
  }

  return normalizeCommonConfig(result.data) as WorkerRuntimeConfig
}

export const initializeWorkerConfig = (
  input: SurgioProjectConfig,
  options: WorkerRuntimeOptions,
): WorkerRuntimeConfig => {
  if (!options?.cache) throw new Error('Worker runtime 必须注入 cache')

  const config = normalizeWorkerConfig(input)
  for (const [emoji, names] of Object.entries(config.flags ?? {})) {
    for (const name of Array.isArray(names) ? names : [names]) {
      addFlagMap(name, emoji)
    }
  }

  return config
}
