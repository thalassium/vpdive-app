import { useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PageTitleSlot } from './pageTitleSlot';

const WIDTH = { narrow: 'max-w-3xl', medium: 'max-w-5xl', wide: 'max-w-6xl' } as const;

/** Un écran principal (onglet Agenda, Cours, Messagerie, Profil) : largeur, marges, espace du haut. */
export function Page({ width = 'narrow', className = '', children }: { width?: keyof typeof WIDTH; className?: string; children: ReactNode }) {
  return <div className={`${WIDTH[width]} mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:pt-6 sm:pb-10 ${className}`}>{children}</div>;
}

/**
 * Barre de titre d'un écran.
 *  - Téléphone : le titre (et `start` / `end`, les flèches du mois) passe dans
 *    l'en-tête de l'appli, à droite du logo ; `actions` n'y va pas (l'action
 *    principale est le bouton flottant, Fab).
 *  - Ordinateur : une ligne fine, `start` et `end` puis le titre à gauche,
 *    `actions` à droite.
 */
export function PageHeader({
  title,
  start,
  end,
  actions,
  live,
  className = '',
}: {
  title: ReactNode;
  start?: ReactNode;
  end?: ReactNode;
  /** Ordinateur : filtres et boutons de l'écran, à droite du titre. */
  actions?: ReactNode;
  /** Le titre change sur place (mois de l'agenda) : annoncé aux lecteurs d'écran. */
  live?: boolean;
  className?: string;
}) {
  const slot = useContext(PageTitleSlot);
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  const heading = (cls: string) => (
    <h1 aria-live={live ? 'polite' : undefined} className={`font-bold text-brand leading-tight ${cls}`}>
      {title}
    </h1>
  );
  // Téléphone : dans l'en-tête de l'appli, à droite du logo ; pas de carte, on gagne sa hauteur.
  if (slot && phone) {
    return createPortal(
      <div className="flex-1 min-w-0 flex items-center gap-0.5">
        {start}
        {heading('flex-1 min-w-0 text-center text-xl truncate')}
        {end}
      </div>,
      slot,
    );
  }
  if (phone) return null;
  return (
    <div className={`flex flex-wrap lg:flex-nowrap items-center gap-x-3 gap-y-3 min-h-12 ${className}`}>
      <div className={`flex items-center min-w-0 lg:flex-1 ${start || end ? '-ml-2' : ''}`}>
        {start}
        {end}
        {heading(`text-2xl lg:text-[1.75rem] truncate ${start || end ? 'ml-1.5' : ''}`)}
      </div>
      {actions && <div className="ml-auto shrink-0 flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}

const PHONE = '(max-width: 639.98px)';
function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
const isPhone = () => window.matchMedia(PHONE).matches;
