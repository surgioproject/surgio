import packageJson from '../../package.json' with { type: 'json' }
import { normalizeCommonConfig } from '../config-normalize.js'
import { projectToRuntimeProjection } from '../project/internal.js'
import { SurgioConfigValidator } from '../validators/index.js'

import { createProviderCore } from './core.js'

import type { SurgioProjectDefinition } from '../project/types.js'
import type { ProviderRuntime, RuntimeOptions } from './public.js'
import type { RuntimeConfig } from './core.js'

export { UnknownFilterError } from './filter.js'
export { createHttpClient } from './http-client.js'
export type {
  ProviderExport,
  ProviderFormat,
  ProviderNode,
  ProviderOutputs,
  ProviderRequestOptions,
  ProviderRuntime,
  ResolvedProvider,
  RuntimeOptions,
} from './public.js'

/** Resolve registered providers without a renderer, template manifest or filesystem loader. */
export const createProviderRuntime = (
  project: SurgioProjectDefinition,
  options: RuntimeOptions,
): ProviderRuntime => {
  if (!options?.cache) throw new Error('Provider runtime 必须注入 cache')
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new TypeError('Surgio project 必须是对象')
  }
  if (
    !project.providers ||
    typeof project.providers !== 'object' ||
    Array.isArray(project.providers)
  ) {
    throw new TypeError('Surgio project 必须提供 providers 对象')
  }
  const { config: input, providers } = projectToRuntimeProjection(project)
  const config = normalizeCommonConfig(
    SurgioConfigValidator.parse(input),
  ) as RuntimeConfig
  return createProviderCore(
    {
      config,
      version: packageJson.version,
      getProviderDefinition: (name) =>
        Object.hasOwn(providers, name) ? providers[name] : undefined,
    },
    options,
  ).providerMethods
}
