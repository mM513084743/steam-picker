import type { SceneCopy } from '../lib/sceneCopy';
import './sceneQuoteBanner.css';

type Props = {
  variant: 'empty' | 'compact';
  copy: SceneCopy;
  quote: string;
};

export function SceneQuoteBanner({ variant, copy, quote }: Props) {
  if (variant === 'empty') {
    return (
      <div className="pk-scene-banner" data-variant="empty" data-scene={copy.id}>
        <span className="pk-scene-subtitle">{copy.subtitle}</span>
        <h2 className="pk-scene-heading">
          <strong>{copy.name}</strong>
        </h2>
        <p className="pk-scene-quote" title={quote}>{quote}</p>
      </div>
    );
  }

  return (
    <div className="pk-scene-banner" data-variant="compact" data-scene={copy.id}>
      <span className="pk-scene-heading">
        <strong>{copy.name}</strong>
        <span className="pk-scene-sep" aria-hidden="true">·</span>
        <span className="pk-scene-subtitle">{copy.subtitle}</span>
      </span>
      <span className="pk-scene-quote" title={quote}>{quote}</span>
    </div>
  );
}
