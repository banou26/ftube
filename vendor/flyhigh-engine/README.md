# FlyHigh Engine 0.20.1 (web build)

FTube's frame generation (APP-1443) runs this engine. The files are the release's web archive, unchanged:
<https://github.com/getflyhigh/flyhigh-engine/releases/tag/v0.20.1>, `flyhigh-v0.20.1-web.tar.gz`, sha256
`6cb6461e3165f1279f8e3f874f87a61d0477bca7bdc34ee24666b5170a27ea71`.

- `flyhigh_web.js`, `flyhigh_web_bg.wasm`, `flyhigh_web.d.ts`: the wasm-bindgen module (`pkg/` in the archive).
- `adapters.js`: the browser adapters shipped next to it. `adapters.d.ts` is FTube's, typing what FTube calls.
- `models/`: the FlyHighFG weights, their manifest and graph. `models.json` and the example are left out.

The code is Apache 2.0 (`LICENSE`, `NOTICE`). The weights are CC BY-NC 4.0 (`models/WEIGHTS_LICENSE.md`).

To update: download the new web archive, check its digest against the release, replace these files, and run
`tests/browser/frame-gen.spec.ts` and `tests/browser/frame-gen-sandbox.spec.ts`.
