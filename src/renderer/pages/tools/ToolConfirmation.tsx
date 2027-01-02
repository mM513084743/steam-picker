import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Modal } from '../../components/Modal';

export function ToolConfirmation({title,children,cancel='取消',confirm,onClose,onConfirm,busy}:{
  title:string; children:ReactNode; cancel?:string; confirm:string;
  onClose:()=>void; onConfirm:()=>void; busy?:boolean;
}) {
  // React's autoFocus runs before Modal calls showModal(). Put focus on
  // the safe action after the child dialog has actually opened.
  const safe = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { safe.current?.focus(); },[]);
  return <Modal title={title} size="sm" onClose={onClose}>
    <p>{children}</p>
    <div className="row gap-10 tool-confirm-actions">
      <button className="btn btn-secondary" ref={safe} onClick={onClose}>{cancel}</button>
      <button className="btn btn-danger-ghost" disabled={busy} onClick={onConfirm}>{confirm}</button>
    </div>
  </Modal>;
}
