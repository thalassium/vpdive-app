import { useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PageTitleSlot } from './pageTitleSlot';

const WIDTH = { narrow: 'max-w-3xl', medium: 'max-w-5xl', wide: 'max-w-6xl' } as const;

/** Un écran principal (onglet Agenda, Cours, Messagerie, Profil) : largeur, marges, espace du haut. */
export function Page({ width = 'narrow', className = '', children }: { width?: keyof typeof WIDTH; className?: string; children: ReactNode }) {
  return <div className={`${WIDTH[width]} mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:py-10 ${className}`}>{children}</div>;
}

/**
 * En-tête d'un écran : une carte, le titre (h1) au centre en marine gras, et
 * une place de chaque côté pour une action (flèches du mois de
 * l'agenda, « Nouvelle conversation »). Les deux places ont la même largeur,
 * même vides : le titre reste centré.
 */
export function PageHeader({
  title,
  start,
  end,
  live,
  className = '',
}: {
  title: ReactNode;
  start?: ReactNode;
  end?: ReactNode;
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
  return (
    <div className={`card flex items-center gap-1 sm:gap-2 px-2 sm:px-4 py-4 sm:py-5 ${className}`}>
      <div className="w-11 shrink-0 flex justify-center">{start}</div>
      <div className="flex-1 min-w-0 text-center">{heading('text-2xl min-[400px]:text-[1.75rem] sm:text-3xl text-balance')}</div>
      <div className="w-11 shrink-0 flex justify-center">{end}</div>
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
