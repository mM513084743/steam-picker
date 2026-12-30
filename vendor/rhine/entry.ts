import { ArchiveScene } from './scene';
import { setGroups, records, fileLocation, archiveColumns } from './data';
import { qualityPresets } from './render-quality';
import { createShelfFrameQueue } from '../../src/renderer/shelf/frameQueue';
import { waitForShelfFrame } from '../../src/renderer/shelf/waitForShelfFrame';
import type { HostMessage, ShelfStage } from '../../src/renderer/shelf/bridge';

const send = (data: object) => parent.postMessage(data, '*'); // packaged parent has a file: origin
const fail = () => send({ type: 'rhine-shelf-error' });

async function start() {
  const scene = new ArchiveScene(document.querySelector('main')!);
  const canvas = scene.renderer.domElement;
  const frames = createShelfFrameQueue(scene.renderer.getContext() as WebGL2RenderingContext, draw);
  let stopped = false;
  let cancelWait: (() => void) | undefined;
  function stop() {
    if (stopped) return;
    cancelWait?.();
    stopped = true;
    fail();
  }
  canvas.addEventListener('webglcontextlost', stop);
  window.addEventListener('pagehide', () => {
    cancelWait?.();
    stopped = true;
    canvas.removeEventListener('webglcontextlost', stop);
    frames.dispose();
    scene.renderer.dispose();
    scene.renderer.forceContextLoss();
  }, {once:true});
  window.addEventListener('resize', () => scene.resize());
  scene.enableSelectionLighting();
  try { await scene.load(); } catch { return stop(); }
  if (stopped) return;
  scene.setQuality({...qualityPresets.original, pixelRatio: 1.25, shadows: 1024, aoSamples: 0});
  scene.setReduced(matchMedia('(prefers-reduced-motion: reduce)').matches);
  canvas.setAttribute('aria-label', '3D 游戏收藏架');
  let current = -1;
  let stage: ShelfStage = 'archive';
  function markMoving() {
    cancelWait?.();
    cancelWait = waitForShelfFrame(stop);
    delete canvas.dataset.presented;
  }
  function present(next: ShelfStage) {
    stage = next;
    scene.setMode(stage === 'archive' ? 'archive' : 'detail');
    scene.setSongStage(stage === 'members');
    markMoving();
  }
  function select(index: number) {
    if (index < 0 || index === current) return;
    const previous = fileLocation(current);
    const next = fileLocation(index);
    current = index;
    const row = next.row - previous.row;
    const navigation = previous.lane === next.lane && Math.abs(row) === 1
      ? {axis:'row' as const, direction:row} : undefined;
    if (stage === 'members') scene.switchMusicAlbum(index, navigation, Math.abs(row) > 1);
    else scene.select(index, navigation);
    markMoving();
  }
  scene.onSelect = (index, _cell, lifted) => {
    const record = records[index];
    if (!record || stage === 'inspect') return;
    send({type: 'rhine-group-selected', groupId: record.groupId, appid: record.album.appid,
      groupName: archiveColumns[fileLocation(index).lane], title: record.title, lifted});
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
          if (stopped) return;
          scene.showMusicArchiveImmediately(performance.now()/1000);
          present(msg.stage);
          send({type: 'rhine-rendered'});
          break;
        }
        case 'rhine-select-group': {
          const index = records.findIndex(r => r.groupId === msg.focus.groupId && r.album.appid === msg.focus.appid);
          if (index < 0) break;
          // Move between columns on the shelf. Retarget the lifted case only
          // while already browsing that column, keeping the chain in place.
          if (stage === 'members' && msg.stage !== stage) present(msg.stage);
          select(index);
          if (msg.stage !== stage) present(msg.stage);
          break;
        }
      }
    } catch { stop(); }
  });
  function draw(seconds: number) {
    scene.update(seconds);
    const cancel = cancelWait;
    if (!cancel) return;
    const target = scene.presentedCase;
    if (!target?.record || target.stage !== stage || target.record !== records[current]) return;
    // A new selection gets a different timer, even when returning to the
    // same game. A late frame must not mark that new selection as ready.
    return () => {
      if (stopped || cancel !== cancelWait) return;
      canvas.setAttribute('aria-label', '3D 游戏收藏架 · ' + target.record.title);
      canvas.dataset.presented = target.stage;
      canvas.dataset.selection = target.record.id;
      cancel();
      cancelWait = undefined;
    };
  }
  let lastFrame = -Infinity;
  function frame(ms: number) {
    if (stopped) return;
    try {
      if (current >= 0 && !document.hidden && ms - lastFrame >= 15 && frames.update(ms)) {
        lastFrame = ms;
      }
      requestAnimationFrame(frame);
    } catch { stop(); }
  }
  requestAnimationFrame(frame);
  send({type:'rhine-shelf-ready'});
}

if (parent !== window) void start().catch(fail);
