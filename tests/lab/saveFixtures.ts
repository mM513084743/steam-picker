import { indexManifest } from '../../src/lab/saves/manifest';
import { planLocations, type Device } from '../../src/lab/saves/paths';
import { SaveSandbox } from '../../src/lab/saves/sandbox';

export const yaml = `
Paper Garden:
  steam: {id: 901}
  id: {steamExtra: [902]}
  files:
    <winDocuments>/Garden/*.sav: {tags: [save], when: [{os: windows,store: steam}]}
    <winDocuments>/Garden/config.txt: {tags: [config]}
    <xdgData>/garden/slots: {tags: [save],when: [{os: linux}]}
    <root>/userdata/<storeUserId>/<storeGameId>/remote: {tags: [save]}
    <base>/ignored: {tags: [save],when: [{store: gog}]}
  launch:
    ignored: []
Second:
  steam: {id: 903}
  cloud: {steam: true}
  files:
    <base>/Save: {tags: [save]}
Third:
  steam: {id: 904}
  cloud: {steam: false}
  files:
    <home>/.local/share/third/**/*.save: {tags: [save],when: [{os: linux}]}
`;
export function fixtures() {
  const lab = new SaveSandbox();
  const games = indexManifest(yaml);
  const game = games.get(901)!;
  const win: Device = {
    name: 'Desktop',
    platform: 'windows',
    account: 1000,
    osUser: 'Player',
    installDir: 'Garden',
  };
  const linux: Device = { ...win, name: 'Linux', platform: 'linux', osUser: 'lin' };
  const proton: Device = { ...win, name: 'Deck', platform: 'proton' };
  const source = planLocations(game, win),
    dest = planLocations(game, proton);
  const slot = 'winDocuments/Garden/slot1.sav';
  return { lab, games, game, win, linux, proton, source, dest, slot };
}
