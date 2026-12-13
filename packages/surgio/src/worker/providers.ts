import packageJson from '../../package.json' with { type: 'json' }
import { projectToRuntimeProjection } from '../project/internal.js'
import { createProviderCore } from '../runtime/core.js'
import { formatProviderNodes } from '../runtime/format.js'
import { getClashNodes } from '../utils/clash.js'

import { initializeWorkerConfig } from './normalize-config.js'

import type {
  ProviderFormat,
  RenderArtifactOptions,
} from '../runtime/public.js'
import type { SubscriptionUserinfo } from '../types.js'
import type { WorkerProjectDefinition, WorkerRuntimeOptions } from './types.js'

export { createHttpClient } from '../runtime/http-client.js'
export type { ProviderFormat } from '../runtime/public.js'

export interface ProviderRuntime {
  /** Resolve a single source so the caller can retain its identity when merging proxies. */
  resolveClashProvider(
    provider: string,
    filter?: RenderArtifactOptions['filter'],
  ): Promise<{
    readonly proxies: ReadonlyArray<Readonly<Record<string, unknown>>>
    readonly subscriptionUserInfo?: SubscriptionUserinfo
  }>
  /** Format providers in the given order, with usage information from the first. */
  exportProviders(
    providers: readonly string[],
    format: ProviderFormat,
    filter?: RenderArtifactOptions['filter'],
  ): Promise<{
    readonly body: string
    readonly subscriptionUserInfo?: SubscriptionUserinfo
  }>
}

/** Use the injected provider cache without loading templates or caching rendered artifacts. */
export const createProviderRuntime = (
  project: WorkerProjectDefinition,
  options: WorkerRuntimeOptions,
): ProviderRuntime => {
  const { config, providers } = projectToRuntimeProjection(project)
  const { resolveProviders, providerRuntime } = createProviderCore(
    {
      config: initializeWorkerConfig(config, options),
      version: packageJson.version,
      getProviderDefinition: (name) =>
        Object.hasOwn(providers, name) ? providers[name] : undefined,
    },
    options,
  )
  const { logger } = providerRuntime

  return {
    async resolveClashProvider(provider, filter) {
      const { nodeList, selectedFilter, subscriptionUserInfo } =
        await resolveProviders({ provider }, { filter })
      return {
        proxies: getClashNodes(nodeList, selectedFilter, { logger }),
        subscriptionUserInfo,
      }
    },
    async exportProviders([provider, ...combineProviders], format, filter) {
      if (!provider) throw new Error('至少需要一个 Provider')
      const { nodeList, selectedFilter, subscriptionUserInfo } =
        await resolveProviders({ provider, combineProviders }, { filter })
      return {
        body: formatProviderNodes(format, nodeList, selectedFilter, { logger }),
        subscriptionUserInfo,
      }
    },
  }
}
