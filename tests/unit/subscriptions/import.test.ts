import { expect, it } from 'vite-plus/test'

import { parseSubscriptions } from '../../../src/subscriptions/import'

// the lines of a real export, with a header in the language of the account
it('reads the channels of a YouTube export, in any language', () => {
  expect(parseSubscriptions([
    'ID de la chaîne,URL de la chaîne,Titre de la chaîne',
    'UC-lHJZR3Gqxm24_Vd_AJ5Yw,http://www.youtube.com/channel/UC-lHJZR3Gqxm24_Vd_AJ5Yw,PewDiePie',
    'UCSMOQeBJ2RAnuFungnQOxLg,http://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg,"Trees, ""tall"" ones"',
    'UCnotachannel,http://www.youtube.com/channel/UCnotachannel,Nobody',
    '',
  ].join('\r\n'))).toEqual([
    { id: 'UC-lHJZR3Gqxm24_Vd_AJ5Yw', name: 'PewDiePie' },
    { id: 'UCSMOQeBJ2RAnuFungnQOxLg', name: 'Trees, "tall" ones' },
  ])
  expect(parseSubscriptions('<html>something else</html>')).toEqual([])
})
