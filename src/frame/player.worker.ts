import { JsAnalyzer, JsExtractor, JsMatchers } from '../../node_modules/youtubei.js/dist/src/utils/javascript/index.js'

/* What youtubei.js does inside its `Player.create`: it searches the 2.6 MB of YouTube's player program for the functions that sign a
   video's address. On the page's own thread that stops everything for half a second to two (measured 2026-12-26). */
addEventListener('message', ({ data: program }: MessageEvent<string>) => {
  const extractions = [
    { friendlyName: 'nsigFunction', match: JsMatchers.nsigMatcher },
    { friendlyName: 'signatureTimestampVar', match: JsMatchers.timestampMatcher, collectDependencies: false },
  ]
  postMessage(new JsExtractor(new JsAnalyzer(program, { extractions })).buildScript({
    disallowSideEffectInitializers: true,
    exportRawValues: true,
    rawValueOnly: ['signatureTimestampVar'],
  }))
})
