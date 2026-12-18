import type { Tab } from '../../hooks/useTab';
import { EmptyCard } from '../Feedback';
import { Page, PageHeader } from '../Page';

export type PlaceholderScreen = Extract<Tab, 'cours' | 'environnement'>;

const SCREEN: Record<PlaceholderScreen, { title: string; empty: string }> = {
  cours: { title: 'Cours', empty: 'Aucun cours pour l’instant.' },
  environnement: { title: 'Environnement', empty: 'Rien pour l’instant.' },
};

/**
 * Les écrans encore à développer (Cours, Environnement) : leur titre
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
