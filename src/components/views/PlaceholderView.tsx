import type { Tab } from '../../hooks/useTab';
import { EmptyCard } from '../Feedback';
import { Page, PageHeader } from '../Page';

export type PlaceholderScreen = Extract<Tab, 'cours' | 'sites' | 'environnement'>;

const SCREEN: Record<PlaceholderScreen, { title: string; empty: string }> = {
  cours: { title: 'Cours', empty: 'Aucun cours pour l’instant.' },
  sites: { title: 'Sites de plongée', empty: 'Aucun site de plongée pour l’instant.' },
  environnement: { title: 'Environnement', empty: 'Rien pour l’instant.' },
};

/**
 * Les écrans encore à développer (Cours, Sites de plongée, Environnement) : leur titre
 * et une carte vide, en attendant leur contenu.
 */
export function PlaceholderView({ screen }: { screen: PlaceholderScreen }) {
  const { title, empty } = SCREEN[screen];
  return (
    <Page>
      <PageHeader title={title} />
      <EmptyCard title={empty} className="mt-6" />
    </Page>
  );
}
