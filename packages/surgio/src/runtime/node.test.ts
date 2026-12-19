import path from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import YAML from 'yaml'

import { TtlCache } from '../cache/core.js'
import { normalizeProjectConfig } from '../config.js'
import { defineCustomProvider, utils } from '../project/authoring.js'
import { defineSurgioProject } from '../project/core.js'
import { projectToRuntimeProjection } from '../project/internal.js'
import { loadSurgioProject } from '../project/node.js'
import { NodeTypeEnum, SupportProviderEnum } from '../types.js'
import { createSurgioRuntime } from '../worker/runtime.js'
import { prependFlag } from '../utils/flag.js'

import { createNodeSurgioRuntime } from './node.js'
import { createProviderRuntime } from './providers.js'
import * as interpreter from './snippet-interpreter.js'

import type { KvStore } from '../cache/types.js'
import type { ProviderFormat } from './public.js'

const fixture = path.resolve(import.meta.dirname, '../../test/fixture/plain')

class MemoryStore implements KvStore {
  readonly values = new Map<string, string>()

  async get(key: string) {
    return this.values.get(key)
  }
  async put(key: string, value: string) {
    this.values.set(key, value)
  }
  async delete(key: string) {
    this.values.delete(key)
  }
  async *list(prefix = '') {
    for (const key of this.values.keys()) if (key.startsWith(prefix)) yield key
  }
  async close() {}
}

describe('Provider runtime', () => {
  test.each(['standalone', 'node', 'worker'])(
    '%s resolves once for multiple formats without fetching rule snippets',
    async (kind) => {
      const url = 'https://provider.example/demo'
      const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const request = new Request(input)
        expect(request.url).toBe(url)
        const name = request.headers.get('x-region') ?? 'Demo'
        return new Response(
          `proxies:\n  - {name: ${name}, type: ss, server: example.org, port: 443, cipher: aes-128-gcm, password: "0001"}`,
          {
            headers: {
              'subscription-userinfo':
                'upload=1; download=2; total=100; expire=2000000000',
            },
          },
        )
      })
      const project = defineSurgioProject({
        artifacts: [],
        templateDir: './unused',
        gateway: {
          passRequestUserAgent: true,
          passRequestHeaders: ['x-region'],
        },
        remoteSnippets: [{ name: 'unused', url: 'https://rules.example/list' }],
        providers: {
          demo: {
            type: SupportProviderEnum.Clash,
            url,
            renameNode: (name) => 'US ' + name,
          },
        },
        customFilters: { mine: (node) => node.provider?.name === 'demo' },
      })
      const options = {
        cache: new TtlCache({ store: new MemoryStore() }),
        fetch: fetchMock,
      }
      const { config, providers } = projectToRuntimeProjection(project)
      const runtime =
        kind === 'standalone'
          ? createProviderRuntime(project, options)
          : kind === 'node'
            ? createNodeSurgioRuntime(
                {
                  source: 'project',
                  cwd: fixture,
                  providers,
                  config: normalizeProjectConfig(fixture, config),
                },
                options,
              )
            : createSurgioRuntime(
                {
                  surgioVersion: 'test',
                  config,
                  providers,
                  templates: {},
                  rawTemplates: {},
                  jsonTemplates: {},
                  artifactTemplates: {},
                },
                options,
              )
      const result = await runtime.resolveProvider('demo', 'customFilters.mine')
      expect(result.name).toBe('demo')
      expect(result.nodes).toMatchObject([
        {
          nodeName: 'US Demo',
          type: NodeTypeEnum.Shadowsocks,
          password: '0001',
        },
      ])
      expect(result.nodes[0]).not.toHaveProperty('provider')
      expect(JSON.stringify(result)).not.toContain(url)
      const proxies = runtime.convert(result.nodes, 'clash')
      expect(proxies).toMatchObject([
        { name: 'US Demo', type: 'ss', password: '0001' },
      ])
      expect(runtime.convert(result.nodes, 'singbox')).toMatchObject({
        outbounds: [{ tag: 'US Demo', type: 'shadowsocks' }],
        endpoints: [],
      })
      expect(runtime.convert(result.nodes, 'egern')).toMatchObject([
        { shadowsocks: { name: 'US Demo' } },
      ])
      expect(runtime.convert(result.nodes, 'surge')).toContain('US Demo = ss')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(result.subscriptionUserInfo).toEqual({
        upload: 1,
        download: 2,
        total: 100,
        expire: 2000000000,
      })
      const exported = await runtime.exportProviders(['demo'], 'clash', 'mine')
      expect(YAML.parse(exported.body)).toEqual({ proxies })
      expect(exported.subscriptionUserInfo).toEqual(result.subscriptionUserInfo)
      const excluded = await runtime.resolveProvider('demo', 'trojanFilter')
      expect(excluded.nodes).toEqual([])
      expect(excluded.subscriptionUserInfo).toEqual(result.subscriptionUserInfo)
      await expect(
        runtime.resolveProvider('demo', 'missing'),
      ).rejects.toMatchObject({ name: 'UnknownFilterError' })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const request = {
        filter: 'mine',
        getNodeListParams: {
          requestUserAgent: 'Example/1',
          requestHeaders: { 'X-Region': 'West', 'x-ignored': 'unused' },
        },
      }
      const scoped = await runtime.resolveProvider('demo', request)
      expect(scoped.nodes[0].nodeName).toBe('US West')
      const sent = new Request(fetchMock.mock.calls[1][0]).headers
      expect(sent.get('user-agent')).toContain('Example/1')
      expect(sent.has('x-ignored')).toBe(false)
      const cached = await runtime.exportProviders(['demo'], 'surge', request)
      expect(cached.body).toContain('US West = ss')
      expect((await runtime.resolveProvider('demo')).nodes[0].nodeName).toBe(
        'US Demo',
      )
      expect(fetchMock).toHaveBeenCalledTimes(2)
    },
  )

  test('passes per-call parameters to nodes and usage without changing project defaults', async () => {
    const runtime = createProviderRuntime(
      {
        artifacts: [],
        customParams: { region: 'default', total: 1 },
        providers: {
          demo: defineCustomProvider({
            nodeList: async ({ region }) => [
              {
                type: NodeTypeEnum.Shadowsocks,
                nodeName: String(region),
                hostname: 'example.org',
                port: 443,
                method: 'aes-128-gcm',
                password: 'demo',
              },
            ],
            getSubscriptionUserInfo: async (params) => ({
              upload: 0,
              download: 0,
              expire: 0,
              total: Number(params?.total),
            }),
          }),
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const [a, b] = await Promise.all([
      runtime.resolveProvider('demo', { getNodeListParams: { region: 'one' } }),
      runtime.exportProviders(['demo'], 'surge', {
        filter: (node) => node.nodeName === 'two',
        getNodeListParams: { region: 'two', total: 2 },
      }),
    ])
    expect(a.nodes[0].nodeName).toBe('one')
    expect(a.subscriptionUserInfo?.total).toBe(1)
    expect(b.body).toContain('two = ss')
    expect(b.subscriptionUserInfo?.total).toBe(2)
    const defaults = await runtime.resolveProvider(
      'demo',
      utils.useSortedKeywords(['default']),
    )
    expect(defaults.nodes[0].nodeName).toBe('default')
    expect(defaults.subscriptionUserInfo?.total).toBe(1)
  })

  test('converting the same nodes does not re-run the provider or its filter', async () => {
    const nodeList = vi.fn(async () => [
      {
        type: NodeTypeEnum.Shadowsocks as const,
        nodeName: 'demo',
        hostname: 'example.org',
        port: 443,
        method: 'aes-128-gcm' as const,
        password: 'demo',
      },
    ])
    const filter = vi.fn(() => true)
    const runtime = createProviderRuntime(
      {
        artifacts: [],
        providers: { demo: defineCustomProvider({ nodeList }) },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const { nodes } = await runtime.resolveProvider('demo', filter)
    const formats: ProviderFormat[] = [
      'clash',
      'clash-provider',
      'egern',
      'singbox',
      'surge',
      'surfboard',
      'quantumultx',
      'loon',
      'shadowsocks',
      'shadowsocksr',
      'v2rayn',
    ]
    const outputs = formats.map((format) =>
      runtime.serialize(runtime.convert(nodes, format), format),
    )
    expect(nodeList).toHaveBeenCalledOnce()
    expect(filter).toHaveBeenCalledOnce()
    for (const [index, format] of formats.entries()) {
      expect(outputs[index]).toBe(
        (await runtime.exportProviders(['demo'], format)).body,
      )
    }
  })

  test('exports in caller order with usage from the first provider', async () => {
    const provider = (name: string, total: number) => ({
      type: SupportProviderEnum.Custom as const,
      nodeList: [
        {
          type: NodeTypeEnum.Shadowsocks as const,
          nodeName: name,
          hostname: 'example.org',
          port: 443,
          method: 'aes-128-gcm' as const,
          password: 'demo',
        },
      ],
      getSubscriptionUserInfo: async () => ({
        upload: 0,
        download: 0,
        total,
        expire: 2000000000,
      }),
    })
    const runtime = createProviderRuntime(
      {
        artifacts: [],
        providers: { one: provider('one', 1), two: provider('two', 2) },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const result = await runtime.exportProviders(['two', 'one'], 'surge')
    expect(result.body).toMatch(/^two = [^\n]+\none = /)
    expect(result.subscriptionUserInfo?.total).toBe(2)
    await expect(runtime.exportProviders([], 'clash')).rejects.toThrow(
      '至少需要一个 Provider',
    )
    await expect(runtime.resolveProvider('missing')).rejects.toThrow('missing')
  })

  test('validates project, providers and cache upfront', () => {
    const cache = new TtlCache({ store: new MemoryStore() })
    expect(() =>
      createProviderRuntime({ artifacts: [], providers: {} }, {} as never),
    ).toThrow('Provider runtime 必须注入 cache')
    expect(() => createProviderRuntime(null as never, { cache })).toThrow(
      TypeError,
    )
    expect(() => createProviderRuntime([] as never, { cache })).toThrow(
      TypeError,
    )
    expect(() =>
      createProviderRuntime({ artifacts: [] } as never, { cache }),
    ).toThrow(TypeError)
    expect(() =>
      createProviderRuntime({ artifacts: [], providers: null } as never, {
        cache,
      }),
    ).toThrow(TypeError)
    expect(() =>
      createProviderRuntime({ artifacts: [], providers: [] } as never, {
        cache,
      }),
    ).toThrow(TypeError)
  })

  test('handles null and array inputs in resolveProvider and fails fast on invalid formats', async () => {
    const nodeList = vi.fn(async () => [
      {
        type: NodeTypeEnum.Shadowsocks as const,
        nodeName: 'demo',
        hostname: 'example.org',
        port: 443,
        method: 'aes-128-gcm' as const,
        password: 'demo',
      },
    ])
    const runtime = createProviderRuntime(
      {
        artifacts: [],
        providers: { demo: defineCustomProvider({ nodeList }) },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )

    expect(
      (await runtime.resolveProvider('demo', null as never)).nodes,
    ).toHaveLength(1)
    await expect(runtime.resolveProvider('demo', [] as never)).rejects.toThrow(
      '使用了无效的过滤器',
    )
    expect(nodeList).toHaveBeenCalledTimes(2)

    await expect(
      runtime.exportProviders(['demo'], 'toString' as never),
    ).rejects.toThrow('Unsupported provider format: toString')
    await expect(
      runtime.exportProviders(['demo'], 'shadowsocks-json' as never),
    ).rejects.toThrow('Unsupported provider format: shadowsocks-json')
    expect(nodeList).toHaveBeenCalledTimes(2)

    expect(() => runtime.convert([], 'toString' as never)).toThrow(
      'Unsupported provider format: toString',
    )
    expect(() => runtime.serialize([] as never, 'toString' as never)).toThrow(
      'Unsupported provider format: toString',
    )
  })

  test('scopes custom flags to each runtime instance', async () => {
    const project = (flags?: Record<string, string>) => ({
      artifacts: [],
      ...(flags ? { flags } : {}),
      providers: {
        demo: defineCustomProvider({
          addFlag: true,
          nodeList: [
            {
              type: NodeTypeEnum.Shadowsocks,
              nodeName: 'US node',
              hostname: 'example.org',
              port: 443,
              method: 'aes-128-gcm',
              password: 'demo',
            },
          ],
        }),
      },
    })
    const customRuntime = createProviderRuntime(project({ '🏴': 'US' }), {
      cache: new TtlCache({ store: new MemoryStore() }),
    })
    const defaultRuntime = createProviderRuntime(project(), {
      cache: new TtlCache({ store: new MemoryStore() }),
    })

    expect(
      (await customRuntime.resolveProvider('demo')).nodes[0].nodeName,
    ).toBe('🏴 US node')
    expect(
      (await defaultRuntime.resolveProvider('demo')).nodes[0].nodeName,
    ).toBe('🇺🇸 US node')
    expect(prependFlag('US')).toBe('🇺🇸 US')
  })
})

describe('Node Surgio runtime', () => {
  test('coalesces remote snippet downloads and reuses each parsed macro', async () => {
    const project = await loadSurgioProject(fixture)
    const parse = vi.spyOn(interpreter, 'parseRestrictedSnippet')
    const fetch = vi.fn(
      async () =>
        new Response(
          '{% macro main(proxy) %}DOMAIN,example.com,{{ proxy }}{% endmacro %}',
        ),
    )
    const info = vi.fn()
    const runtime = createNodeSurgioRuntime(
      {
        ...project,
        providers: {
          demo: { type: SupportProviderEnum.Custom, nodeList: [] },
        },
        config: {
          ...project.config,
          artifacts: ['first', 'second'].map((name) => ({
            name,
            provider: 'demo',
            template: '',
            templateType: 'default' as const,
            templateString:
              "{{ remoteSnippets.rules.main('PROXY') }}\n{{ remoteSnippets.rules.main('DIRECT') }}",
          })),
          remoteSnippets: [
            {
              name: 'rules',
              url: 'https://example.com/macro.tpl',
              surgioSnippet: true,
            },
          ],
        },
      },
      {
        cache: new TtlCache({ store: new MemoryStore() }),
        fetch,
        logger: { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() },
      },
    )

    try {
      const results = await Promise.all([
        runtime.renderArtifact('first'),
        runtime.renderArtifact('second'),
      ])
      for (const result of results) {
        expect(result.body).toBe(
          'DOMAIN,example.com,PROXY\nDOMAIN,example.com,DIRECT',
        )
      }
      expect(fetch).toHaveBeenCalledOnce()
      expect(info).toHaveBeenCalledOnce()
      expect(parse).toHaveBeenCalledTimes(2)
    } finally {
      parse.mockRestore()
      await runtime.close()
    }
  })

  test.each([
    SupportProviderEnum.Clash,
    SupportProviderEnum.ShadowsocksSubscribe,
    SupportProviderEnum.ShadowsocksrSubscribe,
    SupportProviderEnum.V2rayNSubscribe,
    SupportProviderEnum.Trojan,
  ] as const)(
    'Node and Worker expose the URL of %s subscriptions',
    async (type) => {
      const project = await loadSurgioProject(fixture)
      const providers = {
        Oixcloud: { type, url: 'https://provider.example/subscription' },
        custom: { type: SupportProviderEnum.Custom, nodeList: [] },
      } as const
      const options = () => ({
        cache: new TtlCache({ store: new MemoryStore() }),
      })
      const runtimes = [
        createNodeSurgioRuntime({ ...project, providers }, options()),
        createSurgioRuntime(
          {
            surgioVersion: 'test',
            config: { artifacts: [] },
            providers,
            templates: {},
            rawTemplates: {},
            jsonTemplates: {},
            artifactTemplates: {},
          },
          options(),
        ),
      ]

      try {
        for (const runtime of runtimes) {
          expect(await runtime.getProviderInfo('Oixcloud')).toEqual({
            name: 'Oixcloud',
            type,
            url: 'https://provider.example/subscription',
            supportGetSubscriptionUserInfo:
              type !== SupportProviderEnum.V2rayNSubscribe,
          })
          expect(await runtime.getProviderInfo('custom')).toEqual({
            name: 'custom',
            type: SupportProviderEnum.Custom,
            supportGetSubscriptionUserInfo: false,
          })
          expect(await runtime.getProviderInfo('missing')).toBeUndefined()
        }
      } finally {
        await Promise.all(runtimes.map((runtime) => runtime.close()))
      }
    },
  )

  test('exposes custom provider subscription info in artifacts and exports', async () => {
    const project = await loadSurgioProject(fixture)
    const subscriptionUserInfo = {
      upload: 10,
      download: 20,
      total: 100,
      expire: 1_800_000_000,
    }
    const runtime = createNodeSurgioRuntime(
      {
        ...project,
        providers: {
          demo: () =>
            defineCustomProvider({
              nodeList: [],
              getSubscriptionUserInfo: async () => subscriptionUserInfo,
            }),
        },
        config: {
          ...project.config,
          artifacts: [
            {
              name: 'demo',
              provider: 'demo',
              template: '',
              templateType: 'default',
            },
          ],
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )

    try {
      const format = 'clash-provider'
      const results = await Promise.all([
        runtime.renderArtifact('demo', { format }),
        runtime.renderProviders({ providers: 'demo', format }),
      ])
      for (const result of results) {
        expect(result.subscriptionUserInfo).toEqual(subscriptionUserInfo)
        expect(result.subscriptionUserInfoMap).toEqual({
          demo: subscriptionUserInfo,
        })
      }
      expect(await runtime.getProviderInfo('demo')).toMatchObject({
        supportGetSubscriptionUserInfo: true,
      })
      expect(await runtime.getProviderSubscription('demo')).toEqual(
        subscriptionUserInfo,
      )
    } finally {
      await runtime.close()
    }
  })

  test('renders through the shared runtime interface', async () => {
    const project = await loadSurgioProject(fixture)
    const runtime = createNodeSurgioRuntime(project)
    const artifact = runtime.listArtifacts()[0]
    const result = await runtime.renderArtifact(artifact.name)

    expect(result.artifact.name).toBe(artifact.name)
    expect(result.body.length).toBeGreaterThan(0)
    expect(runtime.listProviders().length).toBeGreaterThan(0)
    expect(runtime.getGatewayConfig()?.accessToken).toBe('abcd')
    await runtime.close()
  })

  test('getGatewayConfig 原样带出 authProvider 函数', async () => {
    const authProvider = async () => ({ success: false as const })
    const gateway = { auth: true, accessToken: 'admin', authProvider }
    const project = await loadSurgioProject(fixture)
    // A normalizer that rebuilds gateway field by field would drop the function here.
    const normalized = normalizeProjectConfig(fixture, {
      artifacts: [],
      gateway,
    })

    const direct = createNodeSurgioRuntime({
      ...project,
      config: {
        ...project.config,
        gateway: { ...gateway, passRequestHeaders: [] },
      },
    })
    const normalizedRuntime = createNodeSurgioRuntime({
      ...project,
      config: normalized,
    })

    try {
      expect(direct.getGatewayConfig()?.authProvider).toBe(authProvider)
      expect(normalizedRuntime.getGatewayConfig()?.authProvider).toBe(
        authProvider,
      )
    } finally {
      await Promise.all([direct.close(), normalizedRuntime.close()])
    }
  })

  test('渲染缓存的条目数由配置决定，不随请求变化', async () => {
    const project = await loadSurgioProject(fixture)
    const store = new MemoryStore()
    const debug = vi.fn()
    const runtime = createNodeSurgioRuntime(project, {
      cache: new TtlCache({ store }),
      logger: { debug, info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    })
    const artifact = runtime.listArtifacts()[0]
    const renderedKeys = () =>
      [...store.values.keys()].filter((key) =>
        key.startsWith('rendered-artifact:'),
      )

    await runtime.renderArtifact(artifact.name, {
      downloadUrl: 'https://example.com/get-artifact/demo?a=1&b=2',
      getNodeListParams: {
        requestHeaders: { 'X-Surge-Unlocked-Features': 'vif' },
      },
    })
    await runtime.renderArtifact(artifact.name, {
      downloadUrl: 'https://example.com/get-artifact/demo?b=2&a=1',
      getNodeListParams: {
        requestHeaders: { 'x-surge-unlocked-features': 'vif' },
      },
    })

    expect(renderedKeys()).toHaveLength(1)

    await runtime.renderArtifact(artifact.name, {
      customParams: { foo: 'bar' },
    })
    await runtime.renderArtifact(artifact.name, {
      customParams: { foo: 'baz' },
    })

    expect(renderedKeys()).toHaveLength(1)
    expect(debug).toHaveBeenCalledWith(
      'Artifact %s 跳过渲染缓存：%s',
      artifact.name,
      'customParams.foo 的取值不可枚举',
    )
    await runtime.close()
  })

  test('每次渲染使用请求自带的 accessToken，缓存命中也不串用', async () => {
    const project = await loadSurgioProject(fixture)
    const runtime = createNodeSurgioRuntime(
      {
        ...project,
        providers: {
          demo: { type: SupportProviderEnum.Custom, nodeList: [] },
        },
        config: {
          ...project.config,
          gateway: { passRequestHeaders: [], viewerToken: 'config-viewer' },
          artifacts: [
            {
              name: 'links',
              provider: 'demo',
              template: '',
              templateType: 'default' as const,
              templateString: "{{ getDownloadUrl('a.conf') }}",
            },
          ],
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const bodyFor = async (accessToken: string) =>
      (await runtime.renderArtifact('links', { accessToken })).body

    try {
      for (let round = 0; round < 2; round++) {
        const bodyA = await bodyFor('user-a')
        const bodyB = await bodyFor('user-b')

        expect(bodyA).toContain('access_token=user-a')
        expect(bodyA).not.toContain('user-b')
        expect(bodyA).not.toContain('config-viewer')
        expect(bodyB).toContain('access_token=user-b')
        expect(bodyB).not.toContain('user-a')
      }
    } finally {
      await runtime.close()
    }
  })

  test('renderProviders 的 filter 接受内置和自定义过滤器名称', async () => {
    const project = await loadSurgioProject(fixture)
    const node = (nodeName: string) => ({
      type: NodeTypeEnum.Shadowsocks as const,
      nodeName,
      hostname: 'example.com',
      port: 443,
      method: 'aes-128-gcm',
      password: 'password',
    })
    const runtime = createNodeSurgioRuntime(
      {
        ...project,
        providers: {
          demo: {
            type: SupportProviderEnum.Custom,
            nodeList: [node('🇺🇸 US 1'), node('🇭🇰 HK 1')],
            customFilters: {
              hkOnly: (item: { nodeName: string }) =>
                item.nodeName.includes('HK'),
            },
          },
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const namesFor = async (filter: string) =>
      (
        await runtime.renderProviders({
          providers: 'demo',
          format: 'surge',
          filter,
        })
      ).body
        .trim()
        .split('\n')
        .map((line) => line.split('=')[0].trim())

    try {
      expect(await namesFor('usFilter')).toEqual(['🇺🇸 US 1'])
      expect(await namesFor('hkOnly')).toEqual(['🇭🇰 HK 1'])
      expect(await namesFor('customFilters.hkOnly')).toEqual(['🇭🇰 HK 1'])
      await expect(namesFor('nopeFilter')).rejects.toThrow(
        expect.objectContaining({ name: 'UnknownFilterError' }),
      )
    } finally {
      await runtime.close()
    }
  })

  test('routes formatter warnings to the injected logger', async () => {
    const project = await loadSurgioProject(fixture)
    const warn = vi.fn()
    const runtime = createNodeSurgioRuntime(project, {
      cache: new TtlCache({ store: new MemoryStore() }),
      logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
    })

    await runtime.renderProviders({ providers: 'custom', format: 'singbox' })

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('sing-box 的 snell 节点仅支持 v4、v5 和 v6'),
    )
    await runtime.close()
  })

  test('defaults surgeConfig.enableVless to true and respects global and per-node overrides', async () => {
    const project = await loadSurgioProject(fixture)
    const vlessNode = (
      nodeName: string,
      surgeConfig?: { enableVless?: boolean; vmessAEAD?: boolean },
    ) => ({
      type: NodeTypeEnum.Vless as const,
      nodeName,
      hostname: 'example.com',
      port: 443,
      method: 'none' as const,
      uuid: '1386f85e-657b-4d6e-9d56-78badb75e1fd',
      network: 'tcp' as const,
      ...(surgeConfig ? { surgeConfig } : null),
    })

    const defaultConfig = normalizeProjectConfig(fixture, { artifacts: [] })
    const disabledConfig = normalizeProjectConfig(fixture, {
      artifacts: [],
      surgeConfig: { enableVless: false },
    })

    expect(defaultConfig.surgeConfig?.enableVless).toBe(true)
    expect(disabledConfig.surgeConfig?.enableVless).toBe(false)

    const defaultRuntime = createNodeSurgioRuntime(
      {
        ...project,
        config: defaultConfig,
        providers: {
          demo: {
            type: SupportProviderEnum.Custom,
            nodeList: [
              vlessNode('default-vless'),
              vlessNode('opted-out-vless', { enableVless: false }),
            ],
          },
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )
    const disabledRuntime = createNodeSurgioRuntime(
      {
        ...project,
        config: disabledConfig,
        providers: {
          demo: {
            type: SupportProviderEnum.Custom,
            nodeList: [
              vlessNode('inherited-disabled'),
              vlessNode('other-surge-opt', { vmessAEAD: false }),
              vlessNode('opted-in-vless', { enableVless: true }),
            ],
          },
        },
      },
      { cache: new TtlCache({ store: new MemoryStore() }) },
    )

    try {
      const defaultResult = await defaultRuntime.renderProviders({
        providers: 'demo',
        format: 'surge',
      })
      expect(defaultResult.body).toContain('default-vless = vless,')
      expect(defaultResult.body).not.toContain('opted-out-vless')

      const disabledResult = await disabledRuntime.renderProviders({
        providers: 'demo',
        format: 'surge',
      })
      expect(disabledResult.body).not.toContain('inherited-disabled')
      expect(disabledResult.body).not.toContain('other-surge-opt')
      expect(disabledResult.body).toContain('opted-in-vless = vless,')
    } finally {
      await Promise.all([defaultRuntime.close(), disabledRuntime.close()])
    }
  })
})
