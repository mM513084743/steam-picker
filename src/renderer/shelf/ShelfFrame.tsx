import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { sameShelf, shelfTheme, validSelection, type Focus, type HostMessage, type ShelfGroup, type ShelfStage } from './bridge';
import { waitForShelfFrame } from './waitForShelfFrame';

interface Props {
  groups: ShelfGroup[];
  focus: Focus;
  stage: ShelfStage;
  theme?: string;
  choose: (selection: Focus, lifted: boolean) => void;
  shortcut: (key: string) => void;
  failed: () => void;
}

export function ShelfFrame({groups, focus, stage, theme, choose, shortcut, failed}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const skin = shelfTheme(theme);
  // Changing the live skin must not navigate the iframe or recreate the GPU scene.
  const [src] = useState(() => './shelf/index.html?embed=1&skip-boot=1&' + new URLSearchParams(skin));
  const send = (message: HostMessage) => frame.current?.contentWindow?.postMessage(message, '*');
  const receive = useEffectEvent((event: MessageEvent) => {
    if (!event.source || event.source !== frame.current?.contentWindow || !event.data) return;
    const msg = event.data;
    if (msg.type === 'rhine-shelf-ready') setReady(true);
    if (msg.type === 'rhine-rendered') setVisible(true);
    if (msg.type === 'rhine-shelf-waiting') setWaiting(msg.waiting === true);
    if (msg.type === 'rhine-shelf-error') failed();
    if (document.querySelector('.modal-overlay,.drawer-overlay,dialog[open]')) return;
    if (msg.type === 'rhine-key' && typeof msg.key === 'string') shortcut(msg.key);
    if (msg.type === 'rhine-group-selected' && validSelection(groups, msg))
      choose({groupId:msg.groupId,appid:msg.appid}, event.data.lifted === true);
  });
  const fallback = useEffectEvent(failed);
  useEffect(() => {
    const handler = (e: MessageEvent) => receive(e);
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);
  useEffect(() => {
    if (visible) return;
    return waitForShelfFrame(() => fallback());
  }, [visible]);
  const published = useRef<ShelfGroup[] | null>(null);
  useEffect(() => {
    if (!ready) return;
    send({type:'rhine-set-theme',theme:skin.theme});
    send({type:'rhine-set-style',style:skin.style});
  }, [ready,skin.theme,skin.style]);
  useEffect(() => {
    if (!ready) return;
    // Stage and focus must change together, even when a search result jumps groups.
    const changed = !published.current || !sameShelf(published.current, groups);
    published.current = groups;
    send(changed ? {type:'rhine-set-groups', groups, focus, stage}
      : {type:'rhine-select-group', focus, stage});
  }, [ready,groups,focus.groupId,focus.appid,stage]);

  return <>
    <iframe ref={frame} title="3D 收藏架" className="shelf-frame" src={src}
      data-ready={visible} onError={failed} />
    {!visible && <div className="shelf-loading" role="status">正在布置收藏架…</div>}
    {visible && waiting && <div className="shelf-waiting" role="status">正在切换 3D 画面…</div>}
  </>;
}
