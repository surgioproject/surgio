import { join } from 'path'
import { expect, test, vi } from 'vitest'
import nock from 'nock'

import { loadConfig, normalizeConfig } from '../../config.js'
import { NodeTypeEnum, SupportProviderEnum } from '../../types.js'
import { SurgioError } from '../../utils/errors.js'
import {
  mergeFilters,
  useKeywords,
  useSortedKeywords,
} from '../../filters/index.js'
import { Artifact } from '../artifact.js'
import { createNodeRenderer } from '../template.js'

const resolve = (p: string) => join(__dirname, '../../../test/fixture/', p)

test.each(['definition', 'node list'] as const)(
  'annotates %s errors without advancing initialization',
  async (stage) => {
    const cause = new Error('original cause')
    const error = new SurgioError('provider failed', {
      cause,
      providerName: 'original',
      providerPath: 'original.js',
      nodeIndex: 2,
    })
    const config = normalizeConfig(resolve('plain'), { artifacts: [] })
    const artifact = new Artifact(
      config,
      { name: 'test.conf', template: 'test', provider: 'test' },
      {
        providers: {
          test: () => {
            if (stage === 'definition') throw error
            return {
              type: SupportProviderEnum.Custom,
              nodeList: async () => {
                throw error
              },
            }
          },
        },
      },
    )
    const start = vi.fn()
    const end = vi.fn()
    artifact.on('initProvider:start', start)
    artifact.on('initProvider:end', end)

    await expect(artifact.init()).rejects.toBe(error)
    expect(error).toMatchObject({
      cause,
      providerName: 'test',
      providerPath: 'surgio.project.ts#providers.test',
      nodeIndex: 2,
    })
    expect(artifact.providerMap.size).toBe(stage === 'definition' ? 0 : 1)
    expect(artifact.nodeConfigListMap.size).toBe(0)
    expect(artifact.initProgress).toBe(0)
    expect(artifact.isReady).toBe(false)
    expect(start).toHaveBeenCalledOnce()
    expect(end).not.toHaveBeenCalled()
  },
)

test('missing registered providers keep their original errors', async () => {
  const config = normalizeConfig(resolve('plain'), { artifacts: [] })
  const artifact = new Artifact(
    config,
    { name: 'test.conf', template: 'test', provider: 'missing' },
    { providers: {} },
  )
  const error = await artifact.init().catch((error: unknown) => error)

  expect(error).toBeInstanceOf(Error)
  expect(error).not.toBeInstanceOf(SurgioError)
  expect(error).toMatchObject({
    message: 'Provider missing 未在 Surgio Project 中注册',
  })
})

test('artifact custom filters support predicates and sorted filters', async () => {
  const config = loadConfig(resolve('plain'))
  const customFilters = {
    merged: mergeFilters([useKeywords(['test'])]),
    sorted: useSortedKeywords(['test']),
  }
  const artifact = new Artifact(config, {
    name: 'filters.json',
    template: 'test',
    provider: 'ss',
    customFilters,
  })
  await artifact.init()
  const context = artifact.getRenderContext()

  for (const name of ['merged', 'sorted']) {
    expect(context.customFilters[name]).toBe(
      customFilters[name as keyof typeof customFilters],
    )
    expect(() =>
      context.getSingboxNodeNames(
        context.nodeList,
        context.customFilters[name],
      ),
    ).not.toThrow()
  }
})

test('defaults to Mihomo while preserving explicit Clash cores', () => {
  const fixture = resolve('plain')

  expect(loadConfig(fixture).clashConfig?.clashCore).toBe('clash.meta')
  expect(
    normalizeConfig(fixture, {
      artifacts: [],
      clashConfig: { clashCore: 'clash' },
    }).clashConfig?.clashCore,
  ).toBe('clash')
  expect(
    normalizeConfig(fixture, {
      artifacts: [],
      clashConfig: { clashCore: 'stash' },
    }).clashConfig?.clashCore,
  ).toBe('stash')
})

test('new Artifact()', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const artifact = new Artifact(
    config,
    {
      name: 'new_path.conf',
      template: 'test',
      provider: 'ss',
    },
    { renderer: createNodeRenderer(config.templateDir) },
  )

  expect(artifact.isReady).toBe(false)
  await artifact.init()
  expect(artifact.isReady).toBe(true)

  expect(() => {
    artifact.render()
  }).not.toThrow()

  await expect(async () => {
    await artifact.init()
  }).rejects.toThrow()
})

test('Artifact without renderer', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const artifact = new Artifact(config, {
    name: 'new_path.conf',
    template: 'test',
    provider: 'ss',
  })
  const renderer = createNodeRenderer(config.templateDir)

  expect(() => {
    artifact.render()
  }).toThrow()

  await artifact.init()

  expect(() => {
    artifact.render()
  }).toThrow()
  const instance = await new Artifact(
    config,
    {
      name: 'new_path.conf',
      template: 'test',
      provider: 'ss',
    },
    { renderer },
  ).init()
  instance.render()
})

test('render with extendRenderContext', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const renderer = createNodeRenderer(config.templateDir)

  {
    const artifact = new Artifact(
      config,
      {
        name: 'new_path.conf',
        template: 'extend-render-context',
        provider: 'ss',
      },
      { renderer },
    )
    await artifact.init()

    expect(artifact.render()).toMatchSnapshot()
  }

  {
    const artifact = new Artifact(
      config,
      {
        name: 'new_path.conf',
        template: 'extend-render-context',
        provider: 'ss',
        customParams: {
          foo: 'bar',
        },
      },
      { renderer },
    )
    await artifact.init()

    expect(artifact.render()).toMatchSnapshot()
  }

  {
    const artifact = new Artifact(
      config,
      {
        name: 'new_path.conf',
        template: 'extend-render-context',
        provider: 'ss',
        customParams: {
          foo: 'bar',
        },
      },
      { renderer },
    )
    await artifact.init()

    expect(
      artifact.render({
        foo: 'foo',
      }),
    ).toMatchSnapshot()
  }
})

test('getRenderContext', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const renderer = createNodeRenderer(config.templateDir)
  const artifact = new Artifact(
    config,
    {
      name: 'new_path.conf',
      template: 'extend-render-context',
      provider: 'ss',
    },
    { renderer },
  )

  await artifact.init()

  const ctx = artifact.getRenderContext()

  expect(ctx.downloadUrl).toBe(
    'https://example.com/new_path.conf?access_token=abcd',
  )
  expect(ctx.getUrl('/extend-provider?format=foo')).toBe(
    'https://example.com/extend-provider?format=foo&access_token=abcd',
  )
  expect(ctx.getUrl('get-artifact/test.conf?format=foo')).toBe(
    'https://example.com/get-artifact/test.conf?format=foo&access_token=abcd',
  )
  expect(ctx.getDownloadUrl('test.conf?format=foo')).toBe(
    'https://example.com/test.conf?format=foo&access_token=abcd',
  )
  expect(ctx.customParams).toEqual({
    globalVariable: 'foo',
    globalVariableWillBeRewritten: 'bar',
    subLevel: {
      anotherVariableWillBeRewritten: 'value',
    },
  })
  expect(typeof ctx.getSurgeTailscaleNodes).toBe('function')
  expect(
    ctx.getSurgeTailscaleNodes([
      {
        type: NodeTypeEnum.Tailscale,
        nodeName: 'tailnet',
        authKey: 'tskey-auth-example',
      },
      {
        type: NodeTypeEnum.Tailscale,
        nodeName: 'interactive-tailnet',
      },
    ]),
  ).toBe(
    '[Tailscale tailnet]\nauth-key=tskey-auth-example\n\n[Tailscale interactive-tailnet]\ninteractive-login=true',
  )
})

test('getRenderContext injects the artifact logger into getV2rayNNodes', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const warn = vi.fn()
  const artifact = new Artifact(
    config,
    {
      name: 'new_path.conf',
      template: 'test',
      provider: 'ss',
    },
    {
      renderer: createNodeRenderer(config.templateDir),
      logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn,
        error: vi.fn(),
      },
    },
  )
  await artifact.init()
  const context = artifact.getRenderContext()

  expect(
    context.getV2rayNNodes([
      {
        type: NodeTypeEnum.Hysteria2,
        nodeName: 'lossy node',
        hostname: 'hy2.example.com',
        port: 443,
        password: 'password',
        uploadBandwidth: 100,
      },
    ]),
  ).toContain('hysteria2://')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('uploadBandwidth'))
})

test('Artifact with underlyingProxy', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const renderer = createNodeRenderer(config.templateDir)

  const artifact = new Artifact(
    config,
    {
      name: 'new_path.conf',
      template: 'test',
      provider: 'ss_with_up',
    },
    { renderer },
  )
  await artifact.init()

  expect(artifact.render()).toMatchSnapshot()
})

test('Artifact rejects provider underlyingProxy with MASQUE portHopping', async () => {
  const fixture = resolve('plain')
  const config = loadConfig(fixture)
  const providerName = 'clash_masque_with_up'

  nock('http://artifact-test')
    .get('/masque.yaml')
    .reply(
      200,
      `
proxies: []
`,
    )

  const artifact = new Artifact(config, {
    name: 'new_path.conf',
    template: 'test',
    provider: providerName,
  })

  await expect(artifact.init()).rejects.toThrow('节点配置校验失败')
})
