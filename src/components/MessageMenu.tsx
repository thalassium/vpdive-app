import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { EllipsisVertical } from 'lucide-react';
import { MenuList, type HeaderMenuItem } from './HeaderMenu';
import { usePopover } from '../hooks/usePopover';

/**
 * Les actions d'un message, à la souris : trois points qui apparaissent au survol de sa
 * ligne (`group`, en `relative`) ou au clavier, posés par-dessus son coin sans lui
 * prendre de place. Au doigt, rien ne s'affiche : c'est l'appui long (hooks/useLongPress).
 */
export function MessageMenu({ items }: { items: HeaderMenuItem[] }) {
  // Le menu s'ouvre du côté où il a la place : vers le haut pour les derniers messages.
  const [open, setOpen] = useState<false | 'up' | 'down'>(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const menuId = useId();

  usePopover({ open: !!open, onClose: () => setOpen(false), inside: [box], button, tab: 'close' });
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
  }, [open]);

  const toggle = (e: MouseEvent<HTMLButtonElement>) => setOpen(open ? false : e.currentTarget.getBoundingClientRect().top > window.innerHeight / 2 ? 'up' : 'down');

  return (
    <div
      ref={box}
      className={`absolute right-2 -top-3 z-20 hidden pointer-fine:block ${open ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`}
    >
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-controls={open ? menuId : undefined}
        aria-label="Actions sur le message"
        title="Actions"
        className="w-8 h-8 rounded-lg border border-line bg-surface shadow-card text-muted hover:text-ink inline-flex items-center justify-center"
      >
        <EllipsisVertical className="w-4 h-4" />
      </button>
      {open && (
        // Aux couleurs du fil (surface) : le menu vit sur le papier clair des messages, pas sur une fenêtre.
        <div className={`absolute right-0 ${open === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'} w-44 rounded-xl bg-surface border border-field-border shadow-lift py-1 text-base animate-fade`}>
          <MenuList
            ref={list}
            id={menuId}
            label="Actions sur le message"
            items={items}
            onPick={(it) => {
              // Le focus d'abord sur les trois points : une confirmation ouverte ensuite le leur rend.
              button.current?.focus({ preventScroll: true });
              setOpen(false);
              it.onClick();
            }}
          />
        </div>
      )}
    </div>
  );
}
