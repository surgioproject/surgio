import type { Logger } from '@surgio/logger'
import type { TtlCache } from '../cache/core.js'
import type { GetNodeListParams } from '../provider/types.js'
import type {
  ArtifactConfig,
  NodeFilterType,
  PossibleNodeConfigType,
  SortedNodeFilterType,
  SubscriptionUserinfo,
} from '../types.js'
import type { RuntimeDomainResolver, RuntimeNetworkOptions } from './types.js'

// Distribute over the protocol union to retain protocol-specific properties.
type WithoutProvider<T> = T extends unknown ? Omit<T, 'provider'> : never
export type ProviderNode = Readonly<WithoutProvider<PossibleNodeConfigType>>

export interface ResolvedProvider {
  readonly name: string
  readonly nodes: readonly ProviderNode[]
  readonly subscriptionUserInfo?: SubscriptionUserinfo
}

type ConfigEntry = Readonly<Record<string, unknown>>

export interface ProviderOutputs {
  clash: readonly ConfigEntry[]
  'clash-provider': readonly ConfigEntry[]
  egern: ReadonlyArray<Readonly<Record<string, ConfigEntry>>>
  singbox: {
    readonly outbounds: readonly ConfigEntry[]
    readonly endpoints: readonly ConfigEntry[]
  }
  loon: string
  quantumultx: string
  shadowsocks: string
  shadowsocksr: string
  surfboard: string
  surge: string
  v2rayn: string
}
export type ProviderFormat = keyof ProviderOutputs

export interface RenderArtifactOptions {
  readonly accessToken?: string
  readonly customParams?: Readonly<Record<string, unknown>>
  readonly downloadUrl?: string
  readonly filter?: string | NodeFilterType | SortedNodeFilterType
  readonly format?: ProviderFormat
  readonly getNodeListParams?: Readonly<Record<string, unknown>>
}

export interface RenderProvidersOptions extends RenderArtifactOptions {
  readonly providers: string | ReadonlyArray<string>
  readonly template?: string
}

export interface RuntimeRenderResult {
  readonly body: string
  readonly artifact: ArtifactConfig
  readonly subscriptionUserInfo?: SubscriptionUserinfo
  readonly subscriptionUserInfoMap: Readonly<
    Record<string, SubscriptionUserinfo>
  >
}

export interface ProviderSummary {
  readonly name: string
  readonly type: string
  readonly url?: string
  readonly supportGetSubscriptionUserInfo: boolean
}

export interface ProviderRequestOptions {
  readonly filter?: RenderArtifactOptions['filter']
  /** Merged over project customParams for this request only. */
  readonly getNodeListParams?: Readonly<GetNodeListParams>
}

export interface ProviderExport {
  readonly body: string
  readonly subscriptionUserInfo?: SubscriptionUserinfo
}

export interface ProviderRuntime {
  /** Filter while provider identity is available, then detach the provider instance. */
  resolveProvider(
    provider: string,
    options?: ProviderRequestOptions,
  ): Promise<ResolvedProvider>
  resolveProvider(
    provider: string,
    filter?: RenderArtifactOptions['filter'],
  ): Promise<ResolvedProvider>
  resolveProvider(
    provider: string,
    request?: ProviderRequestOptions | RenderArtifactOptions['filter'],
  ): Promise<ResolvedProvider>
  /** Convert an already resolved list without fetching or re-running provider hooks. */
  convert<F extends ProviderFormat>(
    nodes: readonly ProviderNode[],
    format: F,
  ): ProviderOutputs[F]
  /** Serialize a conversion result using the same encoding as a provider export. */
  serialize<F extends ProviderFormat>(
    output: ProviderOutputs[F],
    format: F,
  ): string
  /** Format providers in the given order, with usage information from the first. */
  exportProviders(
    providers: readonly string[],
    format: ProviderFormat,
    options?: ProviderRequestOptions,
  ): Promise<ProviderExport>
  exportProviders(
    providers: readonly string[],
    format: ProviderFormat,
    filter?: RenderArtifactOptions['filter'],
  ): Promise<ProviderExport>
  exportProviders(
    providers: readonly string[],
    format: ProviderFormat,
    request?: ProviderRequestOptions | RenderArtifactOptions['filter'],
  ): Promise<ProviderExport>
}

export interface SurgioRuntime {
  renderArtifact(
    name: string,
    options?: RenderArtifactOptions,
  ): Promise<RuntimeRenderResult>
  renderProviders(options: RenderProvidersOptions): Promise<RuntimeRenderResult>
  renderTemplate(
    name: string,
    context?: Readonly<Record<string, unknown>>,
  ): Promise<string>
  listArtifacts(): ReadonlyArray<ArtifactConfig>
  listProviders(): ReadonlyArray<string>
  getProviderInfo(name: string): Promise<ProviderSummary | undefined>
  getProviderSubscription(
    name: string,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<SubscriptionUserinfo | undefined>
  getGatewayConfig(): ArtifactRuntimeGatewayConfig | undefined
  resetCache(): Promise<void>
  close(): Promise<void>
}

export type GatewayAuthResult =
  | { readonly success: true; readonly accessToken: string }
  | { readonly success: false }

export type GatewayAuthProvider = (input: {
  readonly request: Request
}) => Promise<GatewayAuthResult>

export interface ArtifactRuntimeGatewayConfig {
  readonly urlBase: string
  readonly publicUrl: string
  readonly coreVersion: string
  readonly accessToken?: string
  readonly viewerToken?: string
  readonly authProvider?: GatewayAuthProvider
  readonly auth?: boolean
  readonly cookieMaxAge?: number
  readonly useCacheOnError?: boolean
  readonly passRequestUserAgent?: boolean
  readonly passRequestHeaders?: ReadonlyArray<string>
}

export interface RuntimeOptions {
  readonly cache: TtlCache
  readonly fetch?: typeof globalThis.fetch
  readonly resolveDomain?: RuntimeDomainResolver
  readonly logger?: Logger
  readonly network?: RuntimeNetworkOptions
}
