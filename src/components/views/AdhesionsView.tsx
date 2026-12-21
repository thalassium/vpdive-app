import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useConfirm } from '../../hooks/useConfirm';
import { setLeaveGuard } from '../../hooks/useTab';
import { message } from '../../lib/errors';
import { vpdive, isSessionLost, type PendingValidation } from '../../services/vpdive';
import { MembershipTab } from '../admin/MembershipTab';
import { PendingDocumentsTab, RegistrationRequestsTab } from '../admin/PendingTabs';
import { RelanceBar, RelanceSummary, RelanceTab } from '../admin/RelanceTab';
import { ReminderSheet } from '../admin/ReminderSheet';
import { type Me } from '../admin/relance';
import { useRegistrationRequests } from '../admin/useRegistrationRequests';
import { useRelance } from '../admin/useRelance';
import { CountBadge } from '../CountBadge';
import { Page, PageHeader } from '../Page';
import { SectionTitle } from '../SectionTitle';
import { Tab as TabItem, TabList, TabPanel } from '../Tabs';

type Tab = 'todo' | 'reconcile' | 'relance' | 'exports';
const TABS: [Tab, string][] = [
  ['todo', 'À traiter'],
  ['reconcile', 'Rapprochement'],
  ['relance', 'Relance'],
  ['exports', 'Exports FFESSM'],
];

/**
 * Gestion des adhésions (#adhesions ; admins, sur ordinateur) : d'abord les
 * membres et documents à valider (tant qu'ils ne le sont pas, les vérifications
 * les voient manquants), puis le rapprochement HelloAsso × FFESSM × VPDive, la
 * relance des inscrits aux prochaines sorties, et les exports FFESSM.
 *
 * VPDive a un pare-feu qui bloque les rafales : tout est lu l'un après l'autre
 * (la file du transport espace les appels), et les fiches membres sont gardées
 * 6 h dans la session.
 */
export function AdhesionsView({ me }: { me: Me }) {
  /** L'onglet choisi par l'admin ; tant qu'il n'en a choisi aucun, celui de l'ouverture (plus bas). */
  const [chosenTab, setChosenTab] = useState<Tab | null>(null);
  const [status, setStatus] = useState({ open: 0, exportsMissing: false });
  const [writing, setWriting] = useState(false);
  /** Rempli par le rapprochement : oublie la fiche d'un membre validé dans « À traiter ». */
  const forgetMember = useRef<((uct: string) => void) | null>(null);
  const { requests, error: requestsError, reload: loadRequests, setRequests } = useRegistrationRequests();
  const [pendingDocs, setPendingDocs] = useState<PendingValidation[] | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const fetchPendingDocs = useCallback(() => {
    vpdive.pendingValidations().then(setPendingDocs, (e) => isSessionLost(e) || setDocsError(message(e)));
  }, []);
  /** « Réessayer » : la liste repasse en lecture, puis est relue. */
  const loadPendingDocs = () => {
    setDocsError(null);
    setPendingDocs(null);
    fetchPendingDocs();
  };
  // À l'ouverture, les listes sont déjà en lecture (null) : il n'y a qu'à les lire.
  useEffect(fetchPendingDocs, [fetchPendingDocs]);
  // Tant que l'admin n'a pas choisi d'onglet : le premier qui a quelque chose à traiter, sinon le rapprochement
  // (« À traiter » pendant la lecture des deux listes).
  const tab: Tab = chosenTab ?? (requests !== null && pendingDocs !== null && !requests.length && !pendingDocs.length ? 'reconcile' : 'todo');
  /**
   * Le rapprochement lit beaucoup (annuaire, HelloAsso, exports, une fiche par membre) :
   * monté à la première visite, puis gardé (données lues une fois).
   * Retenu pendant le rendu (état dérivé d'un rendu précédent), pas dans un effet.
   */
  const membership = tab === 'reconcile' || tab === 'exports' ? tab : null;
  const [membershipOpened, setMembershipOpened] = useState(false);
  if (membership && !membershipOpened) setMembershipOpened(true);
  const relance = useRelance(me);

  // Écriture dans VPDive en cours : quitter l'écran se confirme (le lot s'arrête alors après la fiche en cours).
  const { confirm, confirmDialog } = useConfirm();
  useEffect(() => {
    if (!writing) return;
    setLeaveGuard(() =>
      confirm({ title: 'Quitter quand même ?', message: 'Écriture dans VPDive en cours. Le lot s’arrêtera après la fiche en cours.', confirmLabel: 'Quitter', cancelLabel: 'Continuer' }),
    );
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [writing, confirm]);

  const tabsId = useId();
  const tabId = (key: Tab) => `${tabsId}-tab-${key}`;
  const panelId = (key: Tab) => `${tabsId}-panel-${key}`;
  const counts: Partial<Record<Tab, number>> = { todo: requests && pendingDocs ? requests.length + pendingDocs.length : 0, reconcile: status.open };

  return (
    <Page width="full">
      <PageHeader title="Gestion des adhésions" />
      {/* Activation au clavier par Entrée : ouvrir un onglet lit beaucoup sur VPDive, les flèches ne font que s'y déplacer. */}
      <TabList label="Gestion des adhésions" activation="manual" className="mt-3 mb-4 flex flex-wrap items-center gap-1">
        {TABS.map(([key, text]) => (
          <TabItem
            key={key}
            id={tabId(key)}
            controls={panelId(key)}
            selected={tab === key}
            onSelect={() => {
              setChosenTab(key);
              if (key === 'relance') relance.open();
            }}
            className="px-3"
          >
            {text}
            {!!counts[key] && <CountBadge count={counts[key]} size="sm" tone={key === 'todo' ? 'warn' : 'outline'} />}
            {key === 'exports' && status.exportsMissing && <AlertTriangle role="img" aria-label="export manquant pour la saison" className="w-4 h-4 text-warn" />}
          </TabItem>
        ))}
      </TabList>

      {tab === 'todo' && (
        <TabPanel id={panelId('todo')} labelledBy={tabId('todo')} className="max-w-5xl space-y-8">
          <section>
            <SectionTitle className="mb-3" count={requests && requests.length > 0 ? requests.length : undefined}>
              Membres à valider
            </SectionTitle>
            <RegistrationRequestsTab requests={requests} error={requestsError} onReload={loadRequests} onChange={setRequests} />
          </section>
          <section>
            <SectionTitle className="mb-3" count={pendingDocs && pendingDocs.length > 0 ? pendingDocs.length : undefined}>
              Documents en attente
            </SectionTitle>
            <PendingDocumentsTab
              items={pendingDocs}
              error={docsError}
              onReload={loadPendingDocs}
              onChange={setPendingDocs}
              onForget={(uct) => forgetMember.current?.(uct)}
            />
          </section>
        </TabPanel>
      )}
      {membershipOpened && (
        <TabPanel id={panelId(membership ?? 'reconcile')} labelledBy={tabId(membership ?? 'reconcile')} className={membership ? '' : 'hidden'}>
          <MembershipTab view={membership ?? 'reconcile'} onStatus={setStatus} onWriting={setWriting} forgetRef={forgetMember} />
        </TabPanel>
      )}
      {tab === 'relance' && (
        <TabPanel id={panelId('relance')} labelledBy={tabId('relance')} className="max-w-5xl space-y-3">
          {relance.outings && <RelanceSummary relance={relance} />}
          <RelanceTab relance={relance} />
          {relance.filter !== 'ignored' && relance.active.length > 0 && <RelanceBar relance={relance} />}
        </TabPanel>
      )}

      {relance.reminder && <ReminderSheet key={relance.reminder.rows.map((r) => r.key).join()} {...relance.reminder} me={me} onClose={() => relance.setReminder(null)} />}
      {confirmDialog}
    </Page>
  );
}
