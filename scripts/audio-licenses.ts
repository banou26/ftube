import type { Plugin } from 'vite-plus'

import { readFileSync } from 'node:fs'

const license = (file: string) => readFileSync(new URL(`../node_modules/${file}`, import.meta.url), 'utf8')

/** Both distributions include the notices for the separately loaded encoder. */
export const audioLicenses: Plugin = {
  name: 'ftube-audio-licenses',
  apply: 'build',
  generateBundle () {
    const source = [
      'FTube uses Mediabunny and @mediabunny/mp3-encoder by Vanilagy and contributors under MPL-2.0.',
      'Source and build instructions: https://github.com/Vanilagy/mediabunny/tree/v1.66.8/packages/mp3-encoder',
      license('mediabunny/LICENSE'),
      'MP3 encoding uses the unmodified LAME 3.100 encoder under LGPL-2.0-or-later.',
      'https://lame.sourceforge.io/ and https://sourceforge.net/projects/lame/files/lame/3.100/',
      license('@mediabunny/mp3-encoder/licenses/lame/COPYING'),
    ].join('\n\n')
    this.emitFile({ type: 'asset', fileName: 'audio-licenses.txt', source })
  },
}
