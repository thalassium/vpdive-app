import type { ReactNode } from 'react';

/**
 * Téléphone : l'action principale de l'écran (proposer, nouveau projet,
 * nouvelle conversation), en rond, en bas à droite au-dessus des onglets, à
 * portée de pouce. Une réserve en bas de page évite qu'il cache le dernier
 * élément. Sur ordinateur, l'action est dans la barre de titre (PageHeader).
 */
export function Fab({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <>
      <div aria-hidden className="sm:hidden h-20" />
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        title={label}
        className="sm:hidden fixed z-20 right-4 bottom-[calc(var(--tab-bar)+env(safe-area-inset-bottom)+1rem)] w-14 h-14 rounded-full bg-fill text-on-fill shadow-lift inline-flex items-center justify-center hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {children}
      </button>
    </>
  );
}
