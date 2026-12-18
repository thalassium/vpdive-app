import type { CalendarEvent } from '../../services/vpdive';
import { EmptyCard } from '../Feedback';
import { Page, PageHeader } from '../Page';

/**
 * Cours de plongée du club. Ils viendront d'une base propre au club (pas des
 * sorties VPDive) : tant qu'elle n'existe pas, l'écran est vide.
 */
export function CoursesView(_: { onOpenEvent: (ev: CalendarEvent) => void; onSessionLost: (e: unknown) => boolean }) {
  return (
    <Page>
      <PageHeader title="Cours" />
      <EmptyCard title="Aucun cours pour l’instant." className="mt-6" />
    </Page>
  );
}
