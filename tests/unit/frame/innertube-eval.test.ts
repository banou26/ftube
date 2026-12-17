import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { JsAnalyzer, JsExtractor, Platform } from 'youtubei.js/web'

const decipher = vi.fn(async (_script: string) => ({ n: 'from-agent', sig: 'agent-sig' }))

vi.mock('../../../src/frame/agent', () => ({
  engineAgent: () => ({ decipher }),
  reportEngine: () => {},
  isAgentAwaitingConsent: () => false,
}))

describe('Platform.shim.eval', () => {
  beforeEach(() => {
    vi.resetModules()
    decipher.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('evaluates directly outside CSP/sandbox origins without invoking the agent', async () => {
    vi.stubGlobal('location', { hostname: 'youtube.fkn.app' })
    await import('../../../src/frame/innertube')
    const result = await Platform.shim.eval({ output: 'return { n: "direct" }' } as never, {})
    expect(result).toEqual({ n: 'direct' })
    expect(decipher).not.toHaveBeenCalled()
  })

  it('falls back to the attached page agent when Function construction raises EvalError under CSP', async () => {
    vi.stubGlobal('location', { hostname: '127.0.0.1' })
    const RealFunction = globalThis.Function
    vi.stubGlobal('Function', function BlockedFunction() {
      throw new EvalError("Refused to evaluate a string as JavaScript because 'unsafe-eval' is not allowed")
    } as unknown as FunctionConstructor)
    await import('../../../src/frame/innertube')
    const result = await Platform.shim.eval({ output: 'return { n: "csp" }' } as never, {})
    expect(result).toEqual({ n: 'from-agent', sig: 'agent-sig' })
    expect(decipher).toHaveBeenCalledWith('return { n: "csp" }')
    vi.stubGlobal('Function', RealFunction)
  })

  it('routes sdbx.app tenant origins straight to the page agent without attempting Function evaluation', async () => {
    vi.stubGlobal('location', { hostname: '0abc123.sdbx.app' })
    const spy = vi.fn()
    vi.stubGlobal('Function', spy as unknown as FunctionConstructor)
    await import('../../../src/frame/innertube')
    const result = await Platform.shim.eval({ output: 'return { n: "sdbx" }' } as never, {})
    expect(result).toEqual({ n: 'from-agent', sig: 'agent-sig' })
    expect(spy).not.toHaveBeenCalled()
    expect(decipher).toHaveBeenCalledWith('return { n: "sdbx" }')
  })

  it('compiles repeated decipher calls on the same player script once and runs process with env args', async () => {
    vi.stubGlobal('location', { hostname: 'youtube.fkn.app' })
    const RealFunction = globalThis.Function
    let compileCount = 0
    const CountingFunction = function (...args: string[]) {
      compileCount += 1
      return RealFunction(...args)
    } as unknown as FunctionConstructor
    vi.stubGlobal('Function', CountingFunction)
    await import('../../../src/frame/innertube')
    const base = 'const exportedVars = { mult: 2 };'
    const tail = (n: string, sp: string, s: string) =>
      `\nfunction process(n = "", sp = "", s = "") {\n  return { n: n + "_" + exportedVars.mult, sig: s ? sp + ":" + s : undefined };\n}\n\nreturn process("${n}", "${sp}", "${s}");`
    const first = await Platform.shim.eval(
      { output: base + tail('abc', 'sig', 'xyz') } as never,
      { n: 'abc', sp: 'sig', sig: 'xyz' },
    )
    const second = await Platform.shim.eval(
      { output: base + tail('def', '', '') } as never,
      { n: 'def' },
    )
    expect(first).toEqual({ n: 'abc_2', sig: 'sig:xyz' })
    expect(second).toEqual({ n: 'def_2', sig: undefined })
    expect(compileCount).toBe(1)
  })
})

describe('youtubei.js JsAnalyzer lazy dependency resolution patch', () => {
  it('resolves transitive, forward, and prototype-alias dependencies while skipping unrelated code', () => {
    const playerScript = `
(function(g) {
  var helperA = function(x) { return x + '_a'; };
  var unrelated = function(x) { return helperA(x) + '_unused'; };
  var aliasLeaf = function(x) { return x + '_leaf'; };
  var aliasHelper = function(x) { return aliasLeaf(x) + '_proto'; };
  var ProtoClass = function() {};
  var p;
  p = ProtoClass.prototype;
  p.step = function(x) { return aliasHelper(x); };
  var helperB = function(x) { return helperA(x) + '_b'; };
  var compute = function(x) { return forwardFn(new ProtoClass().step(x)); };
  var forwardFn = function(x) { return helperB(x); };
  var trailingUnrelated = function(x) { return helperB(x); };
})({});
`
    const analyzer = new JsAnalyzer(playerScript, {
      extractions: {
        friendlyName: 'extractedFn',
        collectDependencies: true,
        stopWhenReady: true,
        match: (node) =>
          node.type === 'VariableDeclarator'
          && node.id.type === 'Identifier'
          && node.id.name === 'compute'
            ? node
            : false,
      },
    })

    const extractor = new JsExtractor(analyzer)
    const built = extractor.buildScript({ disallowSideEffectInitializers: true })
    expect(built.exported).toEqual(['extractedFn'])
    expect(analyzer.declaredVariables.get('unrelated')?.dependencies.size).toBe(0)
    expect(analyzer.declaredVariables.has('trailingUnrelated')).toBe(false)
    const protoMeta = analyzer.declaredVariables.get('ProtoClass')
    const stepAlias = [...(protoMeta?.prototypeAliases.get('p.') ?? [])].find((member) => member.name === 'p.step')
    expect([...(stepAlias?.dependencies ?? [])]).toContain('aliasHelper')
    expect(built.output).toContain('p.step =')
    expect(built.output).toContain('aliasLeaf')
    expect(built.output).not.toContain('_unused')

    const extractedFn = new Function(
      `${built.output.replace('p.step = ', 'ProtoClass.prototype.step = ')}\nreturn exportedVars.extractedFn;`,
    )() as (x: string) => string
    expect(extractedFn('ok')).toBe('ok_leaf_proto_a_b')
  })

  it('resolves predeclared forward reassignments under stopWhenReady: false', () => {
    const playerScript = `
(function(g) {
  var helperA = function(x) { return x + '_a'; };
  var unrelated = function(x) { return helperA(x) + '_unused'; };
  var pre;
  var compute = function(x) { return pre(x); };
  var helperB = function(x) { return helperA(x) + '_b'; };
  pre = function(x) { return helperB(x); };
})({});
`
    const analyzer = new JsAnalyzer(playerScript, {
      extractions: {
        friendlyName: 'extractedFn',
        collectDependencies: true,
        stopWhenReady: false,
        match: (node) =>
          node.type === 'VariableDeclarator'
          && node.id.type === 'Identifier'
          && node.id.name === 'compute'
            ? node
            : false,
      },
    })

    const extractor = new JsExtractor(analyzer)
    const built = extractor.buildScript({ disallowSideEffectInitializers: true })
    expect(built.exported).toEqual(['extractedFn'])
    expect(analyzer.declaredVariables.get('unrelated')?.dependencies.size).toBe(0)
    const extractedFn = new Function(`${built.output}\nreturn exportedVars.extractedFn;`)() as (x: string) => string
    expect(extractedFn('ok')).toBe('ok_a_b')
  })
})
