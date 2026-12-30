import { useId, useRef, type ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import './helpTip.css';

export function HelpTip({
  label = '查看说明',
  title,
  children,
}: {
  label?: string;
  title?: string;
  children: ReactNode;
}) {
  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    const pop = popRef.current;
    const btn = btnRef.current;
    if (!pop || !btn) return;
    try {
      if (pop.matches(':popover-open')) {
        pop.hidePopover();
        return;
      }
      pop.showPopover();
      const rect = btn.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      const pad = 12;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let left = rect.left;
      if (left + popRect.width > vw - pad) {
        left = Math.max(pad, rect.right - popRect.width);
      }
      if (left < pad) left = pad;

      let top = rect.bottom + 8;
      if (top + popRect.height > vh - pad) {
        top = Math.max(pad, rect.top - popRect.height - 8);
      }

      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    } catch {
      // Fallback for environments without native popover support
      pop.hidden = !pop.hidden;
    }
  };

  return (
    <span className="ht-wrap">
      <button
        ref={btnRef}
        type="button"
        className="ht-btn"
        aria-label={label}
        aria-controls={id}
        title={title || label}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
      >
        <CircleHelp size={14} aria-hidden="true" />
      </button>
      <div
        ref={popRef}
        id={id}
        popover="auto"
        className="ht-popover"
        role="note"
        onClick={(e) => e.stopPropagation()}
      >
        {title && <div className="ht-title">{title}</div>}
        <div className="ht-body">{children}</div>
      </div>
    </span>
  );
}
