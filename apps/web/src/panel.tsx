import { useId, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from './icons';

const wideScreen = window.matchMedia('(min-width: 64rem)');

function watchWidth(update: () => void) {
  wideScreen.addEventListener('change', update);
  return () => wideScreen.removeEventListener('change', update);
}

/** Docks beside the table on wide screens and opens as a modal sheet elsewhere. */
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const wide = useSyncExternalStore(watchWidth, () => wideScreen.matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const element = dialog.current!;
    if (wide) element.show();
    else element.showModal();
    // Closing before removal lets the browser return focus to the button that opened the panel.
    return () => element.close();
  }, [wide]);

  return (
    <dialog ref={dialog} className={`panel ${wide ? 'docked' : 'sheet'}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => { if (wide && event.key === 'Escape') onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="panel-content">
        <header className="panel-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="tool" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="panel-body">{children}</div>
      </div>
    </dialog>
  );
}
