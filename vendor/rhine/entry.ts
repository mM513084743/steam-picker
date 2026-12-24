import { ArchiveScene } from './scene';
import { setGroups, records, fileLocation, archiveColumns } from './data';
import { qualityPresets } from './render-quality';
import type { HostMessage } from '../../src/renderer/shelf/bridge';

const send = (data: object) => parent.postMessage(data, '*'); // packaged parent has a file: origin
const fail = () => send({ type: 'rhine-shelf-error' });

async function start() {
  const scene = new ArchiveScene(document.querySelector('main')!);
  const canvas = scene.renderer.domElement;
  let stopped = false;
  function stop() {
    stopped = true;
    fail();
  }
  canvas.addEventListener('webglcontextlost', stop);
  window.addEventListener('pagehide', () => {
    stopped = true;
    canvas.removeEventListener('webglcontextlost', stop);
    scene.renderer.dispose();
    scene.renderer.forceContextLoss();
  }, {once:true});
  window.addEventListener('resize', () => scene.resize());
  scene.enableSelectionLighting();
  await scene.load();
  if (stopped) return;
  scene.setQuality({...qualityPresets.original, pixelRatio: 1.25, shadows: 1024, aoSamples: 0});
  scene.setReduced(matchMedia('(prefers-reduced-motion: reduce)').matches);
  canvas.setAttribute('aria-label', '3D 游戏收藏架');
  let current = -1;
  let inspect = false;
  function select(index: number) {
    if (index < 0 || index === current) return;
    const previous = fileLocation(current);
    const next = fileLocation(index);
    current = index;
    const row = next.row - previous.row;
    scene.select(index, previous.lane === next.lane && Math.abs(row) === 1
      ? {axis:'row',direction:row} : undefined);
    if (inspect) scene.setMode('detail');
  }
  scene.onSelect = (index, _cell, lifted) => {
    const record = records[index];
    if (!record || inspect) return;
    send({type: 'rhine-group-selected', groupId: record.groupId, appid: record.album.appid,
      groupName: archiveColumns[fileLocation(index).lane], title: record.title, inspect: lifted});
  };
  const key = (key: string) => send({type:'rhine-key', key});
  scene.onNavigate = (axis, delta) => key(axis === 'row' ?
    (delta > 0 ? 'ArrowDown' : 'ArrowUp') : (delta > 0 ? 'ArrowRight' : 'ArrowLeft'));
  let last = -Infinity;
  window.addEventListener('wheel', event => {
    if (event.timeStamp - last < 110 || !event.deltaY) return;
    last = event.timeStamp;
    scene.onNavigate?.(event.shiftKey ? 'lane' : 'row', Math.sign(event.deltaY));
  });
  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.key === 'Tab') return;
    key(event.key);
  });
  window.addEventListener('message', async (event: MessageEvent<HostMessage>) => {
    if (event.source !== parent || !event.data || stopped) return;
    const msg = event.data;
    try {
      switch(msg.type) {
        case 'rhine-set-theme': scene.setTheme(msg.theme); break;
        case 'rhine-set-style': scene.setStylePreset(msg.style); break;
        case 'rhine-set-groups': {
          setGroups(msg.groups.filter(g => g.games.length));
          if (!records.length) return;
          current = Math.max(0, records.findIndex(r => r.groupId === msg.focus.groupId && r.album.appid === msg.focus.appid));
          await scene.refreshLibrary(current);
          scene.showMusicArchiveImmediately(performance.now()/1000);
          if (inspect) scene.setMode('detail');
          send({type: 'rhine-rendered'});
          break;
        }
        case 'rhine-select-group':
          select(records.findIndex(r => r.groupId === msg.groupId && (!msg.appid || r.album.appid === msg.appid)));
          break;
        case 'rhine-inspect':
          inspect = msg.open;
          if (current >= 0) scene.setMode(inspect ? 'detail' : 'archive');
          break;
      }
    } catch { stop(); }
  });
  let lastFrame = -Infinity;
  function frame(ms: number) {
    if (stopped) return;
    try {
      if (current >= 0 && !document.hidden && ms - lastFrame >= 15) {
        scene.update(ms / 1000);
        lastFrame = ms;
      }
      requestAnimationFrame(frame);
    } catch { stop(); }
  }
  requestAnimationFrame(frame);
  send({type:'rhine-shelf-ready'});
}

if (parent !== window) void start().catch(fail);
