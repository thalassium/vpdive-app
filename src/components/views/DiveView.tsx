import type { DiveScreen } from '../../hooks/useTab';
import { EmptyCard } from '../Feedback';
import { Page, PageHeader } from '../Page';

const SCREEN: Record<DiveScreen, { title: string; empty: string }> = {
  cours: { title: 'Cours', empty: 'Aucun cours pour l’instant.' },
  sites: { title: 'Sites de plongée', empty: 'Aucun site de plongée pour l’instant.' },
};

/**
 * Les écrans du menu Plongée : Cours et Sites de plongée. Ils viendront d'une base propre
 * au club (pas des sorties VPDive) : tant qu'elle n'existe pas, ils sont vides.
 */
export function DiveView({ screen }: { screen: DiveScreen }) {
  const { title, empty } = SCREEN[screen];
  return (
    <Page>
      <PageHeader title={title} />
      <EmptyCard title={empty} className="mt-6" />
    </Page>
  );
}
