import { expect, test } from 'vitest'

import { NodeTypeEnum } from '../types.js'

import { TailscaleNodeConfigValidator } from './tailscale.js'

test('TailscaleNodeConfigValidator accepts the documented field union', () => {
  const result = TailscaleNodeConfigValidator.parse({
    type: NodeTypeEnum.Tailscale,
    nodeName: 'tailnet',
    authKey: 'tskey-auth-example',
    hostname: 'surgio-node',
    controlUrl: 'https://controlplane.tailscale.com',
    exitNode: '100.64.0.1',
    ephemeral: false,
    stateDir: './tailscale',
    udpRelay: false,
    acceptRoutes: true,
    exitNodeAllowLanAccess: false,
    routingMark: 0,
    derpOnly: false,
    idleKeepalive: -1,
    preferIpv6: false,
    dnsServers: ['100.100.100.100', '[fd7a:115c:a1e0::53]:53'],
    mtu: 1280,
    allowPeerAccess: true,
    advertiseExitNode: true,
    advertiseRoutes: ['192.168.1.0/24', 'fd00:1::/64'],
    noErrorAlert: false,
    underlyingProxy: 'DIRECT',
    interfaceName: 'WLAN',
    ipVersion: 'ipv4-prefer',
    ecn: false,
    testUrl: 'http://100.64.0.1/',
    testTimeout: 5,
  })

  expect(result.type).toBe(NodeTypeEnum.Tailscale)
  expect(result.ephemeral!).toBe(false)
  expect(result.routingMark).toBe(0)
  expect(result.idleKeepalive).toBe(-1)
  expect(result.allowPeerAccess).toBe(true)
  expect(result.advertiseExitNode).toBe(true)
  expect(result.advertiseRoutes).toEqual(['192.168.1.0/24', 'fd00:1::/64'])
})

test('TailscaleNodeConfigValidator keeps authKey optional', () => {
  expect(
    TailscaleNodeConfigValidator.safeParse({
      type: NodeTypeEnum.Tailscale,
      nodeName: 'interactive-login',
    }).success,
  ).toBe(true)
})

test('TailscaleNodeConfigValidator accepts every ipVersion spelling', () => {
  for (const ipVersion of ['prefer-v4', 'ipv4-prefer', 'v4_prefer']) {
    expect(
      TailscaleNodeConfigValidator.safeParse({
        type: NodeTypeEnum.Tailscale,
        nodeName: 'tailnet',
        ipVersion,
      }).success,
    ).toBe(true)
  }
})

test('TailscaleNodeConfigValidator accepts numeric boundaries', () => {
  for (const fields of [
    { mtu: 576, routingMark: 0 },
    { mtu: 1420, routingMark: 0xffff_ffff },
  ]) {
    expect(
      TailscaleNodeConfigValidator.safeParse({
        type: NodeTypeEnum.Tailscale,
        nodeName: 'tailnet',
        ...fields,
      }).success,
    ).toBe(true)
  }
})

test('TailscaleNodeConfigValidator accepts valid advertiseRoutes prefixes and false flags', () => {
  const result = TailscaleNodeConfigValidator.parse({
    type: NodeTypeEnum.Tailscale,
    nodeName: 'tailnet',
    allowPeerAccess: false,
    advertiseExitNode: false,
    advertiseRoutes: [
      '10.0.0.0/8',
      '192.168.1.5/32',
      'fd00:1::1/128',
      '::ffff:192.168.1.0/120',
    ],
  })

  expect(result.allowPeerAccess).toBe(false)
  expect(result.advertiseExitNode).toBe(false)
  expect(result.advertiseRoutes).toEqual([
    '10.0.0.0/8',
    '192.168.1.5/32',
    'fd00:1::1/128',
    '::ffff:192.168.1.0/120',
  ])
})

test('TailscaleNodeConfigValidator rejects invalid constrained fields', () => {
  const base = {
    type: NodeTypeEnum.Tailscale,
    nodeName: 'tailnet',
  }

  for (const invalidFields of [
    { controlUrl: 'not-a-url' },
    { ipVersion: 'invalid' },
    { mtu: 575 },
    { mtu: 1421 },
    { routingMark: -1 },
    { routingMark: 0x1_0000_0000 },
    { dnsServers: [] },
    { advertiseRoutes: [] },
    { advertiseRoutes: ['not-a-cidr'] },
    { advertiseRoutes: ['192.168.1.0'] },
    { advertiseRoutes: ['192.168.1.1/24'] },
    { advertiseRoutes: ['fd00:1::1/64'] },
    { advertiseRoutes: ['::ffff:192.168.1.1/120'] },
    { advertiseRoutes: ['0.0.0.0/0'] },
    { advertiseRoutes: ['::/0'] },
    { hostname: '' },
    { authKey: '' },
    { exitNode: '' },
    { stateDir: '' },
  ]) {
    expect(
      TailscaleNodeConfigValidator.safeParse({
        ...base,
        ...invalidFields,
      }).success,
    ).toBe(false)
  }
})
