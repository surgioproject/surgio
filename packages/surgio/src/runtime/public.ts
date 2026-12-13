import type { Logger } from '@surgio/logger'
import type { TtlCache } from '../cache/core.js'
import type {
  ArtifactConfig,
  NodeFilterType,
  SortedNodeFilterType,
  SubscriptionUserinfo,
} from '../types.js'
import type { RuntimeDomainResolver, RuntimeNetworkOptions } from './types.js'

export type ProviderFormat =
  | 'clash'
  | 'clash-provider'
  | 'egern'
  | 'loon'
  | 'quantumultx'
  | 'shadowsocks'
  | 'shadowsocksr'
  | 'singbox'
  | 'surfboard'
  | 'surge'
  | 'v2rayn'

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
