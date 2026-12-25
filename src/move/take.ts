import type { KeptAbout } from '../offline/files'
import type { Given } from './give'

import { readImportedHistory, saveImportedHistory } from '../history/store'
import { keepFiles, readAbout } from '../offline/files'
import { saveSyncedBackgroundImage } from '../theme/background-storage'
import { joinKept } from './join'

/* The hidden frame or the window of ftube.fkn.app that takes what a browser kept at youtube.fkn.app (give.ts). */

const OLD_ORIGIN = 'https://youtube.fkn.app'

const take = async (given: Given) => {
  if ('video' in given) {
    const { video, files } = given
    if (await readAbout(video)) return
    await keepFiles(video, async (create) => {
      for (const file of files) if (file.name !== 'about.json') await file.stream().pipeTo(await create(file.name))
      return JSON.parse(await files.find(({ name }) => name === 'about.json')!.text()) as KeptAbout
    })
    return
  }
  if (given.imported && !await readImportedHistory()) await saveImportedHistory(given.imported)
  for (const { id, bytes, name } of given.pictures) await saveSyncedBackgroundImage(id, bytes, name)
  joinKept(given)
}

addEventListener('message', ({ origin, data, ports: [port] }: MessageEvent<Given>) => {
  if (origin === OLD_ORIGIN) void take(data).then(() => port!.postMessage(undefined), error => port!.postMessage(String(error)))
})
const giver: Window = opener ?? parent
if (giver === self) location.replace('/')
else giver.postMessage('open', OLD_ORIGIN)
