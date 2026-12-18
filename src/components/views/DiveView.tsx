import { useId } from 'react';
import { ChevronRight } from 'lucide-react';
import { DIVE_SCREENS, type DiveScreen } from '../../hooks/useTab';
import type { HeaderMenuItem } from '../HeaderMenu';
import { EmptyCard } from '../Feedback';
import { Page, PageHeader } from '../Page';
import { Tab, TabList, TabPanel } from '../Tabs';

const LABEL: Record<DiveScreen, string> = { cours: 'Cours', sites: 'Sites', gestion: 'Gestion de sortie' };

/**
 * L'onglet Plongée : Cours, Sites de plongée et, pour qui gère des sorties (admins, et DP d'une
 * sortie), Gestion de sortie : DP, Météo, Matériel. Chaque écran a son adresse (#cours, #sites,
 * #gestion) ; un écran que la personne n'a pas (Gestion pour un simple membre) montre Cours.
 */
export function DiveView({ screen, onScreen, manage }: { screen: DiveScreen; onScreen: (s: DiveScreen) => void; manage: HeaderMenuItem[] | null }) {
  const id = useId();
  const screens = DIVE_SCREENS.filter((s) => s !== 'gestion' || manage);
  const shown = screens.includes(screen) ? screen : 'cours';
  return (
    <Page>
      <PageHeader title="Plongée" />
      <TabList label="Plongée" className="mt-4 w-fit max-w-full flex gap-1 overflow-x-auto rounded-full bg-tint p-1">
        {screens.map((s) => (
          <Tab key={s} id={`${id}-${s}`} controls={`${id}-panel`} selected={shown === s} onSelect={() => onScreen(s)} className="h-10 sm:h-10 px-4 min-[400px]:px-5 text-base">
            {LABEL[s]}
          </Tab>
        ))}
      </TabList>
      <TabPanel id={`${id}-panel`} labelledBy={`${id}-${shown}`} className="mt-6">
        {shown === 'cours' && <EmptyCard title="Aucun cours pour l’instant." />}
        {shown === 'sites' && <EmptyCard title="Aucun site de plongée pour l’instant." />}
        {shown === 'gestion' && manage && <MenuCard items={manage} />}
      </TabPanel>
    </Page>
  );
}

/** Une liste d'écrans à ouvrir, en carte : icône, nom, précision, chevron. */
function MenuCard({ items }: { items: HeaderMenuItem[] }) {
  return (
    <div className="card divide-y divide-line overflow-hidden">
      {items.map((it) => (
        <button key={it.label} type="button" onClick={it.onClick} className="w-full flex items-center gap-4 px-4 py-4 text-left hover:bg-raised transition-colors">
          <span className="w-10 h-10 shrink-0 rounded-full bg-tint text-brand inline-flex items-center justify-center">{it.icon}</span>
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-ink">{it.label}</span>
            {it.hint && <span className="block text-sm text-muted">{it.hint}</span>}
          </span>
          <ChevronRight aria-hidden className="w-5 h-5 text-muted shrink-0" />
        </button>
      ))}
    </div>
  );
}
