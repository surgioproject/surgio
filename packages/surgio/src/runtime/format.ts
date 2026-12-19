import YAML from 'yaml'
import { logger as defaultLogger } from '@surgio/logger'

import { applyFilter } from '../filters/index.js'
import { NodeTypeEnum } from '../types.js'
import { getClashNodes } from '../utils/clash.js'
import { getEgernNodes } from '../utils/egern.js'
import { getLoonNodes } from '../utils/loon.js'
import { getShadowsocksNodes, getShadowsocksrNodes } from '../utils/portable.js'
import { getQuantumultXNodes } from '../utils/quantumult.js'
import { getSingboxEndpoints, getSingboxNodes } from '../utils/singbox.js'
import { getSurfboardNodes } from '../utils/surfboard.js'
import { getSurgeNodes } from '../utils/surge.js'
import { getV2rayNNodes } from '../utils/v2rayn.js'

import type {
  NodeFilterType,
  PossibleNodeConfigType,
  SortedNodeFilterType,
} from '../types.js'
import type { ProviderFormat, ProviderOutputs } from './public.js'
import type { FormatterOptions } from './types.js'

type SectionNodeHint = {
  /** 配置段名称。 */
  sectionName: string
  /** 生成该配置段的模板方法。 */
  formatter: string
}

/**
 * Provider 输出的是纯节点列表，装不下独立配置段。留下 section-name 引用会让
 * 客户端加载失败，所以这些节点类型在 Provider 输出中省略，并提示改用能同时
 * 生成配置段的 Artifact 模板方法。
 */
const SECTION_NODES: Record<
  'surge' | 'surfboard',
  { client: string; hints: Partial<Record<NodeTypeEnum, SectionNodeHint>> }
> = {
  surge: {
    client: 'Surge',
    hints: {
      [NodeTypeEnum.Wireguard]: {
        sectionName: 'WireGuard',
        formatter: 'getSurgeWireguardNodes',
      },
      [NodeTypeEnum.Tailscale]: {
        sectionName: 'Tailscale',
        formatter: 'getSurgeTailscaleNodes',
      },
    },
  },
  surfboard: {
    client: 'Surfboard',
    hints: {
      [NodeTypeEnum.Wireguard]: {
        sectionName: 'WireGuard',
        formatter: 'getSurfboardWireguardNodes',
      },
    },
  },
}

type Nodes = ReadonlyArray<PossibleNodeConfigType>

const withoutSectionNodes = (
  format: keyof typeof SECTION_NODES,
  nodes: Nodes,
  options: FormatterOptions,
): Nodes => {
  const entry = SECTION_NODES[format]
  const logger = options.logger ?? defaultLogger
  return nodes.filter((node) => {
    const hint = entry.hints[node.type]
    if (!hint) return true
    logger.warn(
      `${entry.client} Provider 纯节点列表无法包含 ${hint.sectionName} 配置段，节点 ${node.nodeName} 会被省略；请使用完整 Artifact 模板和 ${hint.formatter}`,
    )
    return false
  })
}

const converters: {
  [F in ProviderFormat]: (
    nodes: Nodes,
    options: FormatterOptions,
  ) => ProviderOutputs[F]
} = {
  clash: (nodes, options) => getClashNodes(nodes, undefined, options),
  'clash-provider': (nodes, options) =>
    getClashNodes(nodes, undefined, options),
  egern: (nodes, options) => getEgernNodes(nodes, undefined, options),
  singbox: (nodes, options) => ({
    outbounds: getSingboxNodes(nodes, undefined, options),
    endpoints: getSingboxEndpoints(nodes, undefined, options),
  }),
  surge: (nodes, options) =>
    getSurgeNodes(
      withoutSectionNodes('surge', nodes, options),
      undefined,
      options,
    ),
  surfboard: (nodes, options) =>
    getSurfboardNodes(
      withoutSectionNodes('surfboard', nodes, options),
      undefined,
      options,
    ),
  quantumultx: (nodes, options) =>
    getQuantumultXNodes(nodes, undefined, options),
  loon: (nodes, options) => getLoonNodes(nodes, undefined, options),
  shadowsocks: (nodes) =>
    getShadowsocksNodes(
      nodes.filter((node) => node.type === NodeTypeEnum.Shadowsocks),
    ),
  shadowsocksr: (nodes) =>
    getShadowsocksrNodes(
      nodes.filter((node) => node.type === NodeTypeEnum.Shadowsocksr),
    ),
  v2rayn: (nodes, options) => getV2rayNNodes(nodes, undefined, options),
}

const serializeYamlProxies = (proxies: readonly unknown[]): string =>
  YAML.stringify({ proxies })
const serializeText = (output: string): string => output

const serializers: {
  [F in ProviderFormat]: (output: ProviderOutputs[F]) => string
} = {
  clash: serializeYamlProxies,
  'clash-provider': serializeYamlProxies,
  egern: serializeYamlProxies,
  singbox: (output) => JSON.stringify(output, null, 2),
  surge: serializeText,
  surfboard: serializeText,
  quantumultx: serializeText,
  loon: serializeText,
  shadowsocks: serializeText,
  shadowsocksr: serializeText,
  v2rayn: serializeText,
}

export const assertProviderFormat = (format: string): void => {
  if (!Object.hasOwn(converters, format)) {
    throw new Error(`Unsupported provider format: ${format}`)
  }
}

export const convertProviderNodes = <F extends ProviderFormat>(
  nodes: Nodes,
  format: F,
  options: FormatterOptions,
): ProviderOutputs[F] => {
  assertProviderFormat(format)
  return converters[format](nodes, options)
}

export const serializeProviderOutput = <F extends ProviderFormat>(
  output: ProviderOutputs[F],
  format: F,
): string => {
  assertProviderFormat(format)
  return serializers[format](output)
}

export const formatProviderNodes = (
  format: ProviderFormat,
  nodeList: Nodes,
  filter?: NodeFilterType | SortedNodeFilterType,
  options: FormatterOptions = {},
): string => {
  assertProviderFormat(format)
  return serializeProviderOutput(
    convertProviderNodes(applyFilter(nodeList, filter), format, options),
    format,
  )
}
