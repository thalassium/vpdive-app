import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { Tab as TabItem, TabList, TabPanel } from '../Tabs';
import { useConfirm } from '../../hooks/useConfirm';
import { vpdive, isSessionLost, type PendingValidation } from '../../services/vpdive';
import { MembershipTab } from './MembershipTab';
import { PendingDocumentsTab, RegistrationRequestsTab } from './PendingTabs';
import { useRegistrationRequests } from './useRegistrationRequests';
import { RelanceBar, RelanceSummary, RelanceTab } from './RelanceTab';
import { ReminderSheet } from './ReminderSheet';
import { useRelance } from './useRelance';
import { type Me } from './relance';
import { message } from '../../lib/errors';
import { Dialog, DialogHeader } from '../Dialog';
import { SectionTitle } from '../SectionTitle';
import { CountBadge } from '../CountBadge';

/**
 * Le parcours, dans l'ordre : 1 à traiter (sinon VPDive ignore la personne ou
 * le document), 2 le rapprochement HelloAsso × FFESSM × VPDive. La relance des
 * inscrits aux prochaines sorties est à part.
 */
type Tab = 'todo' | 'reconcile' | 'relance';
const STEPS: ['todo' | 'reconcile', string][] = [
  ['todo', 'À traiter'],
  ['reconcile', 'Rapprochement'],
];

interface Props {
  me: Me;
  onClose: () => void;
}

/**
 * Documentation (admin) : chaque membre inscrit à une sortie des 60 prochains
 * jours dont le dossier VPDive n'est pas en règle à la date de la sortie
 * (règles dans lib/docsCheck.ts), avec relance par e-mail ou dans l'appli.
 *
 * VPDive a un pare-feu qui bloque les rafales : tout est lu l'un après l'autre
 * (la file du transport espace les appels), et les fiches membres sont gardées
 * 6 h dans la session.
 */
export function DocsPanel({ me, onClose }: Props) {
  /**
   * À traiter d'abord : membres à valider, documents en attente (tant qu'ils ne
   * sont pas validés, les vérifications les voient manquants). Puis les
   * vérifications : Adhésions (HelloAsso × FFESSM × VPDive) et Relance.
   */
  /** L'onglet choisi par l'admin ; tant qu'il n'en a choisi aucun, celui de l'ouverture (plus bas). */
  const [chosenTab, setChosenTab] = useState<Tab | null>(null);
  /** Personnes à relier ou à corriger, compté par le rapprochement (une fois monté). */
  const [openCount, setOpenCount] = useState<number | null>(null);
  /** Écriture dans VPDive en cours : le panneau ne se ferme pas. */
  const membershipBusy = useRef(false);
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
  // Tant que l'admin n'a pas choisi d'onglet : le premier qui a quelque chose à traiter, sinon les adhésions
  // (« À traiter » pendant la lecture des deux listes).
  const tab: Tab = chosenTab ?? (requests !== null && pendingDocs !== null && !requests.length && !pendingDocs.length ? 'reconcile' : 'todo');
  const isStep = tab === 'reconcile';
  /**
   * Le rapprochement lit beaucoup (annuaire, HelloAsso, exports, une fiche par membre) :
   * monté à la première visite, puis gardé (données lues une fois).
   * Retenu pendant le rendu (état dérivé d'un rendu précédent), pas dans un effet.
   */
  const [stepsOpened, setStepsOpened] = useState(false);
  if (isStep && !stepsOpened) setStepsOpened(true);
  const relance = useRelance(me);

  // Échap et le bouton Retour (la fenêtre <Dialog>, plus bas) ferment la relance si elle est ouverte (jamais
  // en plein envoi), sinon le panneau (jamais en pleine écriture dans VPDive).
  // useDialog relit ses fonctions à chaque appel : `relance.reminder` y est toujours celui du dernier rendu.
  const { confirm, confirmDialog } = useConfirm();
  /** Identifiants des onglets et de leurs panneaux. */
  const tabsId = useId();
  const tabId = (key: Tab) => `${tabsId}-tab-${key}`;
  const panelId = (key: Tab) => `${tabsId}-panel-${key}`;
  /** Croix, clic à côté, Échap et Retour : pendant une écriture dans VPDive, on demande d'abord (le lot s'arrête après la fiche en cours). */
  const requestClose = async () => {
    if (
      membershipBusy.current &&
      !(await confirm({ title: 'Fermer quand même ?', message: 'Écriture dans VPDive en cours. Le lot s’arrêtera après la fiche en cours.', confirmLabel: 'Fermer', cancelLabel: 'Continuer' }))
    )
      return;
    onClose();
  };

  return (
    <>
      <Dialog
        label="docs"
        onClose={() => (relance.reminder !== null ? relance.setReminder(null) : onClose())}
        canClose={() => {
          if (relance.reminderSending()) return false;
          if (relance.reminder !== null || !membershipBusy.current) return true;
          // Écriture dans VPDive en cours : on ne ferme pas tout de suite, on pose la question (requestClose ferme si accepté).
          void requestClose();
          return false;
        }}
        onBackdrop={() => void requestClose()}
        titleId="docs-title"
        className={`${tab === 'relance' ? 'sm:max-w-5xl' : 'sm:max-w-7xl'} h-dvh sm:h-[92vh]`}
      >
        <DialogHeader
          titleId="docs-title"
          kicker="Admin"
          icon={<FileText className="w-6 h-6 text-brand" />}
          title="Gestion des adhésions"
          onClose={() => void requestClose()}
        >
          {/* Onglets : les deux étapes dans l'ordre, puis la relance. L'onglet choisi est la pilule marine (tab-pill) ;
              la première étape, prioritaire, se signale par sa pastille et son compteur en teinte d'alerte. */}
          {/* Activation au clavier par Entrée : ouvrir une étape lit beaucoup sur VPDive, les flèches ne font que s'y déplacer. */}
          <TabList
            label="Gestion des adhésions"
            activation="manual"
            className="mt-3 flex items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {STEPS.map(([key, text], i) => {
              const count = key === 'todo' ? (requests && pendingDocs ? requests.length + pendingDocs.length : undefined) : openCount ?? undefined;
              const first = key === 'todo';
              const on = tab === key;
              return (
                <TabItem
                  key={key}
                  id={tabId(key)}
                  controls={panelId(key)}
                  selected={on}
                  onSelect={() => setChosenTab(key)}
                  className="px-3"
                >
                  {/* Pastille marine (step-dot) ; celle de l'étape 1, prioritaire, en teinte d'alerte sur fond opaque (lisible aussi sur la pilule marine). */}
                  <span aria-hidden className={`step-dot w-5 h-5 text-xs ${first ? 'bg-surface text-warn border border-warn' : ''}`}>
                    {i + 1}
                  </span>
                  {text}
                  {count !== undefined && count > 0 && (
                    <CountBadge count={count} size="sm" tone={first ? 'warn' : 'outline'} />
                  )}
                </TabItem>
              );
            })}
            <span aria-hidden className="self-center w-px h-6 bg-line mx-2 shrink-0" />
            <TabItem
              id={tabId('relance')}
              controls={panelId('relance')}
              selected={tab === 'relance'}
              onSelect={() => {
                setChosenTab('relance');
                relance.open();
              }}
              className="px-3"
            >
              Relance
            </TabItem>
          </TabList>
          {tab === 'relance' && relance.outings && <RelanceSummary relance={relance} />}
        </DialogHeader>

        {tab === 'todo' && (
          <TabPanel id={panelId('todo')} labelledBy={tabId('todo')} className="flex-1 overflow-y-auto overscroll-contain bg-canvas px-3 sm:px-5 py-4 space-y-8">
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
        {/* Rapprochement : monté à la première visite puis gardé (données lues une fois, compteur dans l'onglet). */}
        {stepsOpened && (
          <TabPanel id={panelId('reconcile')} labelledBy={tabId('reconcile')} className={isStep ? 'flex-1 overflow-y-auto overscroll-contain bg-canvas px-3 sm:px-5 py-4' : 'hidden'}>
            <MembershipTab
              onCounts={setOpenCount}
              onWriting={(busy) => {
                membershipBusy.current = busy;
              }}
              forgetRef={forgetMember}
            />
          </TabPanel>
        )}
        {tab === 'relance' && (
          <TabPanel id={panelId('relance')} labelledBy={tabId('relance')} className="flex-1 overflow-y-auto overscroll-contain bg-canvas px-3 sm:px-4 py-3 space-y-3">
            <RelanceTab relance={relance} />
          </TabPanel>
        )}
        {tab === 'relance' && relance.filter !== 'ignored' && relance.active.length > 0 && <RelanceBar relance={relance} />}

        {relance.reminder && (
          <ReminderSheet
            key={relance.reminder.rows.map((r) => r.key).join()}
            {...relance.reminder}
            me={me}
            onClose={() => relance.setReminder(null)}
            onBusy={relance.setReminderSending}
          />
        )}
      </Dialog>
      {confirmDialog}
    </>
  );
}
