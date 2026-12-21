import { Fish } from 'lucide-react';
import { Page, PageHeader } from '../Page';

/** L'onglet Environnement : une tuile par contenu (Identification des espèces, pour commencer). */
export function EnvironnementView({ onOpen }: { onOpen: (screen: 'identification') => void }) {
  return (
    <Page width="medium">
      <PageHeader title="Environnement" />
      <ul className="mt-4 grid grid-cols-2 sm:grid-cols-3 auto-rows-[6rem] sm:auto-rows-[7rem] gap-2">
        <li>
          <button
            type="button"
            onClick={() => onOpen('identification')}
            className="relative block w-full h-full rounded-2xl overflow-hidden text-left border border-line bg-band text-on-band hover:brightness-110 focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Fish aria-hidden className="absolute left-3 top-3 w-6 h-6 sm:w-8 sm:h-8" />
            <span className="absolute inset-x-0 bottom-0 p-3 block truncate font-bold leading-snug">Identification</span>
          </button>
        </li>
      </ul>
    </Page>
  );
}
