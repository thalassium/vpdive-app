import { useId } from 'react';
import { CloseButton, Dialog } from './Dialog';
import { MenuList, type HeaderMenuItem } from './HeaderMenu';

/**
 * Un menu en panneau qui monte du bas de l'écran (téléphone) : le même contenu que le
 * menu déroulant de l'en-tête sur ordinateur, à portée de pouce.
 *
 * Le panneau a son entrée d'historique (Retour le ferme). Un élément choisi ne s'ouvre
 * qu'une fois cette entrée retirée : l'écran ouvert se pose à sa place dans l'historique,
 * et Retour y ramène à l'écran d'avant, pas à un panneau déjà fermé.
 */
export function MenuSheet({ label, items, onClose }: { label: string; items: HeaderMenuItem[]; onClose: () => void }) {
  const titleId = useId();
  const pick = (it: HeaderMenuItem) => {
    if (it.immediate) {
      it.onClick();
      onClose();
      return;
    }
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      window.removeEventListener('popstate', run);
      it.onClick();
    };
    window.addEventListener('popstate', run);
    setTimeout(run, 400);
    onClose();
  };
  return (
    <Dialog label={label} titleId={titleId} onClose={onClose} className="self-end rounded-t-2xl max-h-[85dvh] pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center justify-between pl-4 pr-2 pt-2">
        <h2 id={titleId} className="text-lg font-bold text-brand">
          {label}
        </h2>
        <CloseButton onClick={onClose} />
      </div>
      <MenuList label={label} items={items} onPick={pick} className="overflow-y-auto pb-3" />
    </Dialog>
  );
}
