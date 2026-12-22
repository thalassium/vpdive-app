import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, ShipWheel } from 'lucide-react';
import { MENU_ITEM_CLS, menuKeys } from './menuKeys';
import { usePopover } from '../hooks/usePopover';

export interface HeaderMenuItem {
  icon: ReactNode;
  label: string;
  hint?: string;
  /** Section du menu : les éléments qui se suivent avec la même section sont réunis sous son intertitre. */
  group?: string;
  /** Réservé aux admins (et au DP d'une sortie) : barre du capitaine et couleur dorée. */
  captain?: boolean;
  /** Panneau du bas : lancé dans le geste même, avant la fermeture (le presse-papiers l'exige). */
  immediate?: boolean;
  onClick: () => void;
}

/** Les éléments à la suite, réunis par section. */
function sections(items: HeaderMenuItem[]) {
  const out: { group?: string; captain?: boolean; items: HeaderMenuItem[] }[] = [];
  for (const it of items) {
    const last = out.at(-1);
    if (last && last.group === it.group) last.items.push(it);
    else out.push({ group: it.group, captain: it.captain, items: [it] });
  }
  return out;
}

/**
 * Menu de l'en-tête (« Plongée », « Admin ») : une icône, le libellé à
 * partir du grand écran (le rond devient alors une pilule), et la liste de ses
 * écrans au clic. `active` : un de ses écrans est ouvert, le bouton passe en
 * marine plein (on voit d'où vient la fenêtre).
 *
 * Clavier : le focus va au premier écran à l'ouverture, ↑ ↓ Début Fin pour se
 * déplacer, Échap ou Tab pour refermer. Un écran choisi s'ouvre avec le focus
 * rendu d'abord au bouton du menu : c'est là qu'il revient à sa fermeture.
 */
/** `tab` : le bouton prend le style des onglets de l'en-tête (tab-pill), pour un menu rangé parmi eux. */
export function HeaderMenu({ icon, label, items, active, tab }: { icon: ReactNode; label: string; items: HeaderMenuItem[]; active?: boolean; tab?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // Clic ailleurs, Échap (focus rendu au bouton) ou Tab : le menu se referme.
  usePopover({ open, onClose: () => setOpen(false), inside: [box], button, tab: 'close' });
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        title={label}
        data-active={tab && active ? '' : undefined}
        className={
          tab ? 'tab-pill px-3' : `icon-btn-ring lg:w-auto lg:px-3.5 gap-2 text-sm font-semibold ${active ? 'bg-fill text-on-fill border-fill hover:bg-fill-hover' : open ? 'bg-raised' : ''}`
        }
      >
        {icon}
        <span className={tab ? 'hidden md:inline' : 'hidden lg:inline'}>{label}</span>
        {!tab && <ChevronDown aria-hidden className="hidden lg:block w-4 h-4" />}
      </button>
      {open && (
        // Téléphone : toute la largeur sous l'en-tête, le bouton n'étant pas au bord droit ;
        // au-delà, sous le bouton, aligné à sa droite. Le titre est hors du role="menu",
        // qui ne contient que ses éléments.
        <div className={`fixed inset-x-3 top-[5rem] sm:absolute sm:inset-x-auto ${tab ? 'sm:left-0' : 'sm:right-0'} sm:top-full sm:mt-2 sm:w-[17rem] max-h-[calc(100dvh-6rem)] overflow-y-auto panel border border-field-border border-t-[3px] border-t-brand z-40 animate-fade py-1`}>
          <p aria-hidden className="label px-4 pt-1.5 pb-1">
            {label}
          </p>
          <MenuList
            ref={list}
            id={menuId}
            label={label}
            items={items}
            onPick={(it) => {
              // Le focus d'abord sur le bouton du menu : l'écran ouvert le prend comme point de retour.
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

/**
 * Les éléments d'un menu (role="menu"), réunis par section sous leur intertitre :
 * le menu déroulant de l'en-tête, et sur téléphone le panneau du bas (Plongée).
 * `onPick` reçoit l'élément choisi : à l'appelant de refermer, puis de lancer `onClick`.
 */
export function MenuList({
  ref,
  id,
  label,
  items,
  onPick,
  className,
}: {
  ref?: Ref<HTMLDivElement>;
  id?: string;
  label: string;
  items: HeaderMenuItem[];
  onPick: (it: HeaderMenuItem) => void;
  className?: string;
}) {
  return (
    <div ref={ref} id={id} role="menu" aria-label={label} onKeyDown={menuKeys} className={className}>
      {sections(items).map((s, i) => (
        <div key={s.group ?? i} role={s.group ? 'group' : undefined} aria-label={s.group} className={i > 0 ? 'mt-1 border-t border-line pt-1' : undefined}>
          {s.group && (
            <p aria-hidden className={`px-4 pt-1.5 pb-1 ${s.captain ? 'flex items-center gap-1.5 text-sm font-semibold text-captain' : 'label'}`}>
              {s.captain && <ShipWheel className="w-3.5 h-3.5 shrink-0" />}
              {s.group}
            </p>
          )}
          {s.items.map((it) => (
            <button key={it.label} type="button" role="menuitem" tabIndex={-1} onClick={() => onPick(it)} className={`${MENU_ITEM_CLS} text-ink`}>
              <span className={`${it.captain ? 'text-captain' : 'text-brand'} shrink-0`}>{it.icon}</span>
              <span className="min-w-0">
                <span className="block">{it.label}</span>
                {it.hint && <span className="block text-sm text-muted">{it.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
