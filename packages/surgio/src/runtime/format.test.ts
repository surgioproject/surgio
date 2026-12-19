import YAML from 'yaml'
import { expect, test, vi } from 'vitest'

import { NodeTypeEnum } from '../types.js'

import {
  convertProviderNodes,
  formatProviderNodes,
  serializeProviderOutput,
} from './format.js'

test('rejects the removed Shadowsocks JSON output format', () => {
  expect(() => formatProviderNodes('shadowsocks-json' as never, [])).toThrow(
    'Unsupported provider format: shadowsocks-json',
  )
})

test('passes the runtime logger to the v2rayN formatter', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'v2rayn',
    [
      {
        type: NodeTypeEnum.Hysteria2,
        nodeName: 'lossy node',
        hostname: 'hy2.example.com',
        port: 443,
        password: 'password',
        uploadBandwidth: 100,
      },
    ],
    undefined,
    {
      logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn,
        error: vi.fn(),
      },
    },
  )

  expect(output).toContain('hysteria2://')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('uploadBandwidth'))
})

test('places WireGuard nodes in sing-box endpoints', () => {
  const output = convertProviderNodes(
    [
      {
        type: NodeTypeEnum.Wireguard,
        nodeName: 'wireguard',
        selfIp: '10.0.0.2',
        privateKey: 'private-key',
        peers: [
          {
            endpoint: 'wg.example.com:51820',
            publicKey: 'public-key',
          },
        ],
      },
    ],
    'singbox',
    {},
  )
  expect(JSON.parse(serializeProviderOutput(output, 'singbox'))).toEqual(output)

  expect(output.outbounds).toEqual([])
  expect(output.endpoints).toEqual([
    {
      type: 'wireguard',
      tag: 'wireguard',
      address: ['10.0.0.2/32'],
      private_key: 'private-key',
      peers: [
        {
          address: 'wg.example.com',
          port: 51820,
          public_key: 'public-key',
          allowed_ips: ['0.0.0.0/0'],
        },
      ],
    },
  ])
})

test('formats Egern provider nodes as a proxies list', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'egern',
    [
      {
        type: NodeTypeEnum.Shadowsocks,
        nodeName: 'ss',
        hostname: 'ss.example.com',
        port: 8388,
        method: 'aes-256-gcm',
        password: 'password',
      },
      {
        type: NodeTypeEnum.Tuic,
        nodeName: 'tuic-v4',
        hostname: 'tuic.example.com',
        port: 443,
        token: 'token',
      },
    ],
    undefined,
    { logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } },
  )

  expect(YAML.parse(output)).toEqual({
    proxies: [
      {
        shadowsocks: {
          name: 'ss',
          server: 'ss.example.com',
          port: 8388,
          method: 'aes-256-gcm',
          password: 'password',
        },
      },
    ],
  })
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('TUIC v4'))
})

test('formats AnyTLS fields for sing-box', () => {
  const output = JSON.parse(
    formatProviderNodes('singbox', [
      {
        type: NodeTypeEnum.AnyTLS,
        nodeName: 'anytls',
        hostname: 'anytls.example.com',
        port: 443,
        password: 'password',
        udpRelay: false,
        idleSessionCheckInterval: 0,
        idleSessionTimeout: 30,
        minIdleSessions: 0,
      },
    ]),
  )

  expect(output.outbounds).toEqual([
    {
      type: 'anytls',
      tag: 'anytls',
      server: 'anytls.example.com',
      server_port: 443,
      password: 'password',
      idle_session_check_interval: '0s',
      idle_session_timeout: '30s',
      min_idle_session: 0,
      tls: { enabled: true },
    },
  ])
  expect(output.endpoints).toEqual([])
})

test('Surfboard provider lists omit WireGuard without leaving section references', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'surfboard',
    [
      {
        type: NodeTypeEnum.Wireguard,
        nodeName: 'wg',
        privateKey: 'private',
        selfIp: '10.0.0.2',
        peers: [
          {
            publicKey: 'public',
            endpoint: 'example.com:51820',
            allowedIps: '0.0.0.0/0',
          },
        ],
      },
      {
        type: NodeTypeEnum.AnyTLS,
        nodeName: 'anytls',
        hostname: 'example.com',
        port: 443,
        password: 'secret',
      },
      {
        type: NodeTypeEnum.Wireguard,
        nodeName: 'disabled',
        enable: false,
        privateKey: 'private',
        selfIp: '10.0.0.2',
        peers: [
          {
            publicKey: 'public',
            endpoint: 'example.com:51820',
            allowedIps: '0.0.0.0/0',
          },
        ],
      },
    ],
    undefined,
    { logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } },
  )
  expect(output).toBe('anytls = anytls, example.com, 443, password=secret')
  expect(warn).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('getSurfboardWireguardNodes'),
  )
})

test('Surge provider lists omit WireGuard without leaving section references', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'surge',
    [
      {
        type: NodeTypeEnum.Wireguard,
        nodeName: 'wg',
        privateKey: 'private',
        selfIp: '10.0.0.2',
        peers: [
          {
            publicKey: 'public',
            endpoint: 'example.com:51820',
            allowedIps: '0.0.0.0/0',
          },
        ],
      },
      {
        type: NodeTypeEnum.AnyTLS,
        nodeName: 'anytls',
        hostname: 'example.com',
        port: 443,
        password: 'secret',
      },
    ],
    undefined,
    { logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } },
  )

  expect(output).toBe('anytls = anytls, example.com, 443, password=secret')
  expect(warn).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('getSurgeWireguardNodes'),
  )
})

test('Surge provider lists omit Tailscale without leaving section references', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'surge',
    [
      {
        type: NodeTypeEnum.Tailscale,
        nodeName: 'tailnet',
        authKey: 'tskey-auth-example',
      },
      {
        type: NodeTypeEnum.AnyTLS,
        nodeName: 'anytls',
        hostname: 'example.com',
        port: 443,
        password: 'secret',
      },
    ],
    undefined,
    { logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } },
  )

  expect(output).toBe('anytls = anytls, example.com, 443, password=secret')
  expect(warn).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith(
    'Surge Provider 纯节点列表无法包含 Tailscale 配置段，节点 tailnet 会被省略；请使用完整 Artifact 模板和 getSurgeTailscaleNodes',
  )
})

test('Surfboard provider keeps reporting Tailscale as unsupported', () => {
  const warn = vi.fn()
  const output = formatProviderNodes(
    'surfboard',
    [
      {
        type: NodeTypeEnum.Tailscale,
        nodeName: 'tailnet',
        authKey: 'tskey-auth-example',
      },
      {
        type: NodeTypeEnum.AnyTLS,
        nodeName: 'anytls',
        hostname: 'example.com',
        port: 443,
        password: 'secret',
      },
    ],
    undefined,
    { logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } },
  )

  expect(output).toBe('anytls = anytls, example.com, 443, password=secret')
  expect(warn).toHaveBeenCalledWith(
    'Surfboard 不支持 tailscale，节点 tailnet 会被省略',
  )
})

test('Shadowsocks exports apply the filter instead of passing it as a group name', () => {
  const shared = {
    hostname: 'example.org',
    port: 443,
    password: 'demo',
    method: 'aes-128-gcm',
  }
  const nodes = [
    { ...shared, type: NodeTypeEnum.Shadowsocks as const, nodeName: 'ss' },
    {
      ...shared,
      type: NodeTypeEnum.Shadowsocksr as const,
      nodeName: 'ssr',
      protocol: 'origin',
      protoparam: '',
      obfs: 'plain',
      obfsparam: '',
    },
  ]
  for (const format of ['shadowsocks', 'shadowsocksr'] as const) {
    const complete = formatProviderNodes(format, nodes)
    expect(complete).toMatch(/^ssr?:\/\//)
    expect(formatProviderNodes(format, nodes, () => true)).toBe(complete)
    expect(formatProviderNodes(format, nodes, () => false)).toBe('')
  }
})

test('rejects prototype keys as provider formats', () => {
  expect(() => convertProviderNodes([], 'toString' as never, {})).toThrow(
    'Unsupported provider format: toString',
  )
  expect(() =>
    serializeProviderOutput('' as never, 'toString' as never),
  ).toThrow('Unsupported provider format: toString')
})
