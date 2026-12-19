import { logger as defaultLogger } from '@surgio/logger'

import { applyFilter } from '../filters/index.js'
import { createProvider } from '../provider/create-provider.js'
import { createFlagPrepender } from '../utils/flag.js'
import { ArtifactValidator } from '../validators/index.js'

import {
  createArtifactRenderContext,
  mapConcurrent,
  mergeObjects,
  prepareProvider,
} from './artifact.js'
import { buildRenderedArtifactCacheKey } from './cache-key.js'
import { createDefaultDomainResolver } from './dns.js'
import { resolveFilterByName } from './filter.js'
import {
  assertProviderFormat,
  convertProviderNodes,
  formatProviderNodes,
  serializeProviderOutput,
} from './format.js'
import { createHttpClient } from './http-client.js'
import { withProviderError } from './provider-error.js'
import { loadRemoteSnippets } from './remote-snippet.js'

import type { ProjectProviderDefinition } from '../project/types.js'
import type {
  GetNodeListParams,
  PossibleProviderType,
} from '../provider/types.js'
import type {
  ArtifactConfig,
  CommandConfigAfterNormalize,
  RemoteSnippet,
  SubscriptionUserinfo,
} from '../types.js'
import type { CacheKeyScope } from './cache-key.js'
import type {
  ProviderRequestOptions,
  ProviderRuntime,
  RenderArtifactOptions,
  RenderProvidersOptions,
  RuntimeOptions,
  RuntimeRenderResult,
  SurgioRuntime,
} from './public.js'
import type { Renderer } from './renderer.js'
import type { PreparedProvider } from './artifact.js'
import type { ProviderRuntimeContext } from './types.js'

export type RuntimeConfig = CommandConfigAfterNormalize & {
  readonly publicUrl: string
  readonly urlBase: string
}

/** 平台 adapter 只需提供配置来源、Provider 查找、本地片段和渲染器。 */
export interface RuntimePlatform {
  readonly config: RuntimeConfig
  readonly version: string
  readonly renderer: Renderer
  readonly cacheScope: CacheKeyScope
  listProviders(): ReadonlyArray<string>
  getProviderDefinition(name: string): ProjectProviderDefinition | undefined
  loadSnippet(name: string): RemoteSnippet
}

interface RenderData {
  readonly body: string
  readonly subscriptionUserInfo?: SubscriptionUserinfo
  readonly subscriptionUserInfoMap: Readonly<
    Record<string, SubscriptionUserinfo>
  >
}

type ProviderSelection = Pick<
  ArtifactConfig,
  | 'provider'
  | 'combineProviders'
  | 'customParams'
  | 'customFilters'
  | 'subscriptionUserInfoProvider'
>

// Sorted filters are objects too. Keep their filter method bound to the filter.
const providerOptions = (
  input?: ProviderRequestOptions | RenderArtifactOptions['filter'] | null,
): ProviderRequestOptions =>
  input == null
    ? {}
    : typeof input === 'object' &&
        !Array.isArray(input) &&
        !('supportSort' in input)
      ? input
      : { filter: input as RenderArtifactOptions['filter'] }

/** Shared by the full runtime and consumers that only need provider data. */
export const createProviderCore = (
  platform: Pick<
    RuntimePlatform,
    'config' | 'version' | 'getProviderDefinition'
  >,
  options: RuntimeOptions,
) => {
  const { config } = platform
  const { cache } = options
  const logger = options.logger ?? defaultLogger
  const network = options.network ?? {}
  const concurrency = network.concurrency ?? 5
  const resolveDomain = options.resolveDomain ?? createDefaultDomainResolver()
  const prependNodeFlag = createFlagPrepender(config.flags)
  const providerRuntime: ProviderRuntimeContext = {
    cache,
    config,
    httpClient: createHttpClient({
      fetch: options.fetch,
      retry: network.retry ?? 1,
      timeout: network.timeout ?? 10_000,
    }),
    logger,
    providerCacheTtl: network.providerCacheTtl ?? 10 * 60_000,
    version: platform.version,
  }

  const getProvider = async (
    name: string,
  ): Promise<PossibleProviderType | undefined> => {
    const definition = platform.getProviderDefinition(name)
    return definition
      ? createProvider(name, definition, providerRuntime)
      : undefined
  }

  const requireProvider = async (
    name: string,
  ): Promise<PossibleProviderType> => {
    const provider = await getProvider(name)
    if (!provider) throw new Error(`Provider ${name} 不存在`)
    return provider
  }

  const loadProviders = (
    artifact: ProviderSelection,
    renderOptions: RenderArtifactOptions,
  ): Promise<PreparedProvider[]> =>
    mapConcurrent(
      [artifact.provider, ...(artifact.combineProviders ?? [])],
      concurrency,
      (providerName) =>
        withProviderError({ providerName }, async () =>
          prepareProvider({
            provider: await requireProvider(providerName),
            providerName,
            params: mergeObjects(
              config.customParams,
              artifact.customParams,
              renderOptions.getNodeListParams,
            ) as GetNodeListParams,
            config,
            concurrency,
            resolveDomain: (domain) => resolveDomain(domain, network.timeout),
            logger,
            providerRuntime,
            prependFlag: prependNodeFlag,
          }),
        ),
    )

  const resolveProviders = async (
    artifact: ProviderSelection,
    renderOptions: RenderArtifactOptions,
  ) => {
    const providerResults = await loadProviders(artifact, renderOptions)
    const nodeList = providerResults.flatMap((result) => result.nodeList)
    const mainProvider = providerResults.find(
      (result) => result.provider.name === artifact.provider,
    )!.provider
    const customFilters = {
      ...config.customFilters,
      ...mainProvider.config.customFilters,
      ...artifact.customFilters,
    }
    const subscriptionUserInfoMap = Object.fromEntries(
      providerResults.flatMap((result) =>
        result.subscriptionUserInfo
          ? [[result.provider.name, result.subscriptionUserInfo] as const]
          : [],
      ),
    )
    const subscriptionUserInfo =
      subscriptionUserInfoMap[
        artifact.subscriptionUserInfoProvider ?? artifact.provider
      ]
    const selectedFilter =
      typeof renderOptions.filter === 'string'
        ? resolveFilterByName(renderOptions.filter, {
            customFilters,
            providerOverrides: {
              netflixFilter: mainProvider.config.netflixFilter,
              youtubePremiumFilter: mainProvider.config.youtubePremiumFilter,
            },
          })
        : renderOptions.filter

    return {
      nodeList,
      mainProvider,
      customFilters,
      selectedFilter,
      subscriptionUserInfo,
      subscriptionUserInfoMap,
    }
  }

  const providerMethods: ProviderRuntime = {
    async resolveProvider(provider, request) {
      const { nodeList, selectedFilter, subscriptionUserInfo } =
        await resolveProviders({ provider }, providerOptions(request))
      const nodes = applyFilter(nodeList, selectedFilter).map(
        ({ provider: _provider, ...node }) => node,
      )
      return { name: provider, nodes, subscriptionUserInfo }
    },
    convert: (nodes, format) => convertProviderNodes(nodes, format, { logger }),
    serialize: serializeProviderOutput,
    async exportProviders([provider, ...combineProviders], format, request) {
      if (!provider) throw new Error('至少需要一个 Provider')
      assertProviderFormat(format)
      const { nodeList, selectedFilter, subscriptionUserInfo } =
        await resolveProviders(
          { provider, combineProviders },
          providerOptions(request),
        )
      return {
        body: formatProviderNodes(format, nodeList, selectedFilter, { logger }),
        subscriptionUserInfo,
      }
    },
  }

  return {
    providerMethods,
    getProvider,
    requireProvider,
    resolveProviders,
    providerRuntime,
    concurrency,
  }
}

export const createRuntimeCore = (
  platform: RuntimePlatform,
  options: RuntimeOptions,
): SurgioRuntime & ProviderRuntime => {
  const { config, renderer } = platform
  const { cache, network = {} } = options
  const {
    providerMethods,
    getProvider,
    requireProvider,
    resolveProviders,
    providerRuntime,
    concurrency,
  } = createProviderCore(platform, options)
  const { logger } = providerRuntime

  const getArtifact = (name: string): ArtifactConfig => {
    const artifact = config.artifacts.find((item) => item.name === name)
    if (!artifact) throw new Error(`Artifact ${name} 不存在`)
    return artifact
  }

  const renderFresh = async (
    artifact: ArtifactConfig,
    renderOptions: RenderArtifactOptions,
  ): Promise<RenderData> => {
    const {
      nodeList,
      mainProvider,
      customFilters,
      selectedFilter,
      subscriptionUserInfo,
      subscriptionUserInfoMap,
    } = await resolveProviders(artifact, renderOptions)

    if (renderOptions.format) {
      const body = formatProviderNodes(
        renderOptions.format,
        nodeList,
        selectedFilter,
        { logger },
      )
      return { body, subscriptionUserInfo, subscriptionUserInfoMap }
    }

    const renderContext = createArtifactRenderContext({
      artifact,
      config,
      nodeList,
      mainProvider,
      customFilters,
      customParams: mergeObjects(
        config.customParams,
        artifact.customParams,
        renderOptions.customParams,
      ),
      remoteSnippetList: await loadRemoteSnippets(config.remoteSnippets ?? [], {
        cache,
        cacheTtl: network.remoteSnippetCacheTtl ?? 12 * 60 * 60_000,
        concurrency,
        httpClient: providerRuntime.httpClient,
        logger,
      }),
      downloadUrl: renderOptions.downloadUrl,
      accessToken: renderOptions.accessToken,
      loadSnippet: platform.loadSnippet,
      logger,
    })
    const body = renderer.renderArtifact(artifact, renderContext)
    return { body, subscriptionUserInfo, subscriptionUserInfoMap }
  }

  const render = async (
    artifact: ArtifactConfig,
    renderOptions: RenderArtifactOptions = {},
  ): Promise<RuntimeRenderResult> => {
    const cacheKey = buildRenderedArtifactCacheKey(
      platform.cacheScope,
      artifact,
      renderOptions,
    )
    if (!cacheKey.cacheable) {
      logger.debug(
        'Artifact %s 跳过渲染缓存：%s',
        artifact.name,
        cacheKey.reason,
      )
      return { ...(await renderFresh(artifact, renderOptions)), artifact }
    }

    const data = await cache.wrap<RenderData>(
      cacheKey.key,
      () => renderFresh(artifact, renderOptions),
      network.artifactCacheTtl ?? providerRuntime.providerCacheTtl,
    )
    return { ...data, artifact }
  }

  return {
    ...providerMethods,
    renderArtifact(name, renderOptions) {
      return render(getArtifact(name), renderOptions)
    },
    renderProviders(renderOptions: RenderProvidersOptions) {
      const providers = Array.isArray(renderOptions.providers)
        ? renderOptions.providers
        : [renderOptions.providers]
      if (!providers.length) throw new Error('至少需要一个 Provider')
      const artifact = ArtifactValidator.parse({
        name: `providers:${providers.join(',')}`,
        provider: providers[0],
        combineProviders: providers.slice(1),
        template: renderOptions.template ?? '',
      })
      return render(artifact, {
        ...renderOptions,
        format: renderOptions.template
          ? renderOptions.format
          : (renderOptions.format ?? 'clash'),
      })
    },
    async renderTemplate(name, context = {}) {
      return renderer.renderTemplate(
        name.endsWith('.tpl') ? name : `${name}.tpl`,
        context,
      )
    },
    listArtifacts() {
      return [...config.artifacts]
    },
    listProviders() {
      return platform.listProviders()
    },
    async getProviderInfo(name) {
      const provider = await getProvider(name)
      if (!provider) return undefined
      return {
        name: provider.name,
        type: provider.type,
        ...('url' in provider && typeof provider.url === 'string'
          ? { url: provider.url }
          : null),
        supportGetSubscriptionUserInfo: provider.supportGetSubscriptionUserInfo,
      }
    },
    async getProviderSubscription(name, params = {}) {
      const provider = await requireProvider(name)
      return provider.getSubscriptionUserInfo(params as GetNodeListParams)
    },
    getGatewayConfig() {
      return {
        urlBase: config.urlBase,
        publicUrl: config.publicUrl,
        coreVersion: platform.version,
        ...config.gateway,
      }
    },
    resetCache() {
      return cache.reset()
    },
    close() {
      return cache.close()
    },
  }
}
