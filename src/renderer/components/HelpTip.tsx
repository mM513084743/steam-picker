import { useId, type ReactNode } from 'react';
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

  return (
    <span className="ht-wrap">
      <button
        type="button"
        className="ht-btn"
        aria-label={label}
        aria-controls={id}
        popoverTarget={id}
        title={title || label}
        onClick={(e) => e.stopPropagation()}
      >
        <CircleHelp size={14} aria-hidden="true" />
      </button>
      <div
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
