import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BookOpenCheck, ClipboardList, Eye, CalendarDays, CalendarSync, FileWarning, GraduationCap, Handshake, MapPin, MessageCircle, Package, RefreshCw, Settings, UserRound, Users, Waves, Wind, BarChart3 } from 'lucide-react';
import { Logo } from './components/Brand';
import { LoginPage } from './components/LoginPage';
import { PageTitleSlot } from './components/pageTitleSlot';
import { StandardCalendar } from './components/StandardCalendar';
import { EventBookingModal } from './components/EventBookingModal';
import { SeaBackdrop } from './components/SeaBackdrop';
import { HeaderMenu, type HeaderMenuItem } from './components/HeaderMenu';
import { AccountMenu } from './components/AccountMenu';
import { ROLE_LABEL } from './lib/roleLabels';
import { Avatar } from './components/Avatar';
import { CountBadge } from './components/CountBadge';
import { Failure } from './components/Feedback';
import { GabianLoader } from './components/Gabian';
import { Page } from './components/Page';
import { ErrorBoundary, PanelError } from './components/ErrorBoundary';
import { ReconnectDialog } from './components/ReconnectDialog';
import { PlaceholderView } from './components/views/PlaceholderView';
import { SitesView } from './components/views/SitesView';
import { EnvironnementView } from './components/views/EnvironnementView';
import { Gorgon } from './components/Gorgon';
import { MenuSheet } from './components/MenuSheet';
import { vpdive, isSessionLost, type CalendarEvent, type Session } from './services/vpdive';
import { DP_SCAN_FAILED } from './services/dpEvents';
import type { AppRole } from './services/appApi';
import { inBackground } from './lib/clientErrors';
import { useSessionState } from './hooks/useSessionState';
import { useMe } from './hooks/useMe';
import { useDpEvents } from './hooks/useDpEvents';
import { useViewAs } from './hooks/useViewAs';
import { useUnread } from './hooks/useUnread';
import { useTraining } from './hooks/useTraining';
import { useTab, NAV, isDiveScreen, navOf, type NavId } from './hooks/useTab';
import { usePhone } from './hooks/usePhone';
import { useAgenda } from './hooks/useAgenda';
import { useClubAgenda } from './hooks/useClubAgenda';
import { ClubEventDialog, ExternalEventDialog } from './components/agenda/ClubEventDialog';
import { EventForm } from './components/agenda/EventForm';
import { ReviewDialog } from './components/agenda/ReviewDialog';
import { SubscribeDialog } from './components/agenda/SubscribeDialog';
import { CLUB_PREFIX, EXTERNAL_PREFIX } from './lib/clubAgenda';
import type { ClubEvent, ExternalEvent, WorkGroup } from './services/communityApi';
import type { ThemeId } from './lib/themes';
import { MemberSheetProvider } from './components/member/MemberSheetContext';
import { MemberSheetButton } from './components/member/MemberLink';
import { canOpenMember } from './lib/memberSheet';

// Hors du paquet principal : l'agenda et la fiche de réservation s'affichent tout de suite, le reste
// est téléchargé en tâche de fond peu après la connexion (preloadScreens), pour s'ouvrir sans attente.
const screens = {
  dp: () => import('./components/dp/DpPanel'),
  material: () => import('./components/admin/MaterialPanel'),
  docs: () => import('./components/views/AdhesionsView'),
  stats: () => import('./components/admin/StatsPanel'),
  weather: () => import('./components/admin/WeatherPanel'),
  members: () => import('./components/MembersPanel'),
  training: () => import('./components/training/TrainingPanel'),
  messages: () => import('./components/views/MessagesView'),
  engagement: () => import('./components/views/EngagementView'),
  groups: () => import('./components/engagement/GroupDialog'),
  groupForm: () => import('./components/engagement/GroupForm'),
  feeds: () => import('./components/admin/CalendarFeedsPanel'),
  profile: () => import('./components/views/ProfileView'),
  identification: () => import('./components/views/IdentificationView'),
};
const DpPanel = lazy(() => screens.dp().then((m) => ({ default: m.DpPanel })));
const MaterialPanel = lazy(() => screens.material().then((m) => ({ default: m.MaterialPanel })));
const AdhesionsView = lazy(() => screens.docs().then((m) => ({ default: m.AdhesionsView })));
const StatsPanel = lazy(() => screens.stats().then((m) => ({ default: m.StatsPanel })));
const WeatherPanel = lazy(() => screens.weather().then((m) => ({ default: m.WeatherPanel })));
const MembersPanel = lazy(() => screens.members().then((m) => ({ default: m.MembersPanel })));
const TrainingPanel = lazy(() => screens.training().then((m) => ({ default: m.TrainingPanel })));
const MessagesView = lazy(() => screens.messages().then((m) => ({ default: m.MessagesView })));
const ProfileView = lazy(() => screens.profile().then((m) => ({ default: m.ProfileView })));
const EngagementView = lazy(() => screens.engagement().then((m) => ({ default: m.EngagementView })));
const GroupDialog = lazy(() => screens.groups().then((m) => ({ default: m.GroupDialog })));
const GroupForm = lazy(() => screens.groupForm().then((m) => ({ default: m.GroupForm })));
const IdentificationView = lazy(() => screens.identification().then((m) => ({ default: m.IdentificationView })));
const CalendarFeedsPanel = lazy(() => screens.feeds().then((m) => ({ default: m.CalendarFeedsPanel })));

type Screen = keyof typeof screens;

/** Les écrans qu'un rôle peut ouvrir : seuls ceux-là sont préchargés (un membre ne télécharge pas l'administration). */
function screensFor(role: AppRole, isDp: boolean): Screen[] {
  const list: Screen[] = ['messages', 'profile', 'engagement', 'groups', 'groupForm', 'identification'];
  if (role !== 'member' || isDp) list.push('dp', 'weather');
  if (role !== 'member') list.push('material', 'docs', 'members', 'training', 'feeds');
  if (role === 'superadmin') list.push('stats');
  return list;
}

/** Écrans déjà téléchargés (ou en cours) depuis l'ouverture de la page. */
const preloaded = new Set<Screen>();

/**
 * Télécharge ces écrans quand la page est au repos (les menus et onglets s'ouvrent alors sans
 * cadre de chargement). Un échec ici est sans conséquence (lib/clientErrors : pas de
 * rechargement de la page en tâche de fond) : l'écran réessaiera à son ouverture.
 */
function preloadScreens(list: Screen[]): () => void {
  const todo = list.filter((s) => !preloaded.has(s));
  if (!todo.length) return () => {};
  const run = () =>
    todo.forEach((s) => {
      preloaded.add(s);
      void inBackground<unknown>(screens[s]).catch(() => preloaded.delete(s));
    });
  if ('requestIdleCallback' in window) {
    const id = window.requestIdleCallback(run, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(run, 2000);
  return () => clearTimeout(id);
}

export default function App() {
  const { session, setSession, lost, logout, reconnected } = useSessionState();

  // Premier lancement, ou après « Se déconnecter » : la page de connexion entière.
  if (!session) return <LoginPage onLoginSuccess={setSession} />;

  return (
    <>
      {/* Clé = membre : un autre compte remonte tout de zéro, rien (rôle, menu DP, pastille, « voir en tant que ») ne survit au changement. */}
      <SignedIn key={String(session.userId ?? session.email)} session={session} onLogout={logout} />
      {lost && <ReconnectDialog notice={lost} email={session.email} onReconnected={reconnected} onLogout={() => void logout()} />}
    </>
  );
}

/** Tout ce qui dépend d'une session connectée : état, appels VPDive et écran principal. */
function SignedIn({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const { month, setMonth, events: vpdiveEvents, loadedRange, isLoading, error, loadEvents } = useAgenda();
  const [activeEvent, setActiveEvent] = useState<CalendarEvent | null>(null);
  const [diveSheet, setDiveSheet] = useState(false);
  /** Téléphone : la place du titre de l'écran dans l'en-tête, à droite du logo. */
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  const [panel, setPanel] = useState<'dp' | 'weather' | 'material' | 'members' | 'stats' | 'training' | 'feeds' | null>(null);
  /** Agenda participatif : fiche d'un événement du club (par son id) ou d'un agenda importé, formulaire, validation, abonnement. */
  const [clubOpen, setClubOpen] = useState<string | null>(null);
  const [externalOpen, setExternalOpen] = useState<ExternalEvent | null>(null);
  const [eventForm, setEventForm] = useState<{ event: ClubEvent | null; day: string | null; groupId: string | null } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  /** Engagement : groupe ouvert (par son id), formulaire de groupe (null : nouveau). */
  const [groupOpen, setGroupOpen] = useState<string | null>(null);
  const [groupForm, setGroupForm] = useState<{ group: WorkGroup | null; theme?: ThemeId | null } | null>(null);
  const [dpEvent, setDpEvent] = useState<CalendarEvent | null>(null);
  const { me, meError, fetchMe, retryMe } = useMe();
  /** Photo relue sur VPDive pour les sessions enregistrées avant que la session la garde. */
  const [fetchedPicture, setFetchedPicture] = useState<string | undefined>(undefined);
  // La photo relue (à l’ouverture du profil) passe avant celle gardée dans la session.
  const picture = fetchedPicture ?? session.picture;
  const { tab: address, goTo } = useTab();
  const phone = usePhone();
  const { unread, refreshUnread } = useUnread();
  // Groupe à ouvrir dans la Messagerie : touché dans une notification (public/sw.js), appli fermée (?group=) ou ouverte (message), ou choisi dans Engagement.
  const [groupToOpen, setGroupToOpen] = useState<string | null>(() => new URLSearchParams(location.search).get('group'));
  const openInMessages = useCallback((id: string) => {
    setGroupToOpen(id);
    // Vers la Messagerie par l'adresse : useTab suit le changement (et Retour le défait).
    if (location.hash !== '#messages') location.hash = 'messages';
  }, []);
  useEffect(() => {
    if (location.search) history.replaceState(history.state, '', `${location.pathname}${location.hash}`);
    const onMessage = (e: MessageEvent) => {
      const id = (e.data as { openGroup?: unknown } | null)?.openGroup;
      if (typeof id === 'string') openInMessages(id);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [openInMessages]);
  const {
    viewAs,
    start: startViewAs,
    stop: stopViewAs,
    retry: retryViewAs,
  } = useViewAs(() => {
    setActiveEvent(null);
    setPanel(null);
  });
  // Rôle dans l'appli, décidé par le serveur (server/handler.ts) : super-admin,
  // admin (admin VPDive dont le rôle n'a pas été retiré) ou membre.
  const realRole = me?.role ?? 'member';
  const role = viewAs?.role ?? realRole;
  const isAdmin = role === 'admin' || role === 'superadmin';
  // #adhesions : aux admins, sur ordinateur ; sinon l'agenda (le rôle se lit d'abord).
  const tab = address === 'adhesions' && (phone || (me && !isAdmin)) ? 'agenda' : address;
  const dp = useDpEvents(session, me?.role === 'member');
  const club = useClubAgenda(month, { events: vpdiveEvents, loadedRange }, me, isAdmin);
  const events = club.events;
  const meRef = { uct: me?.uct ?? '', name: `${session.firstName} ${session.lastName}`.trim() || session.email };
  const groups = club.groups ?? [];
  /** Groupes qu'on peut choisir comme organisateur d'un événement : tous pour un admin, les siens sinon. */
  const formGroups = isAdmin ? groups : groups.filter((g) => g.members.some((m) => m.uct === meRef.uct));
  const openEvent = (ev: CalendarEvent) => {
    if (ev.source === 'club') setClubOpen(ev.token.slice(CLUB_PREFIX.length));
    else if (ev.source === 'external') setExternalOpen(club.external.find((x) => `${EXTERNAL_PREFIX}${x.id}` === ev.token) ?? null);
    else setActiveEvent(ev);
  };
  /** La fiche ouverte suit les relectures (validation, inscription) ; un événement vu depuis un groupe, hors du mois, reste tel quel. */
  const [clubSnapshot, setClubSnapshot] = useState<ClubEvent | null>(null);
  /** Compteur des changements d'événements du club (validés, modifiés, proposés) : l'onglet Engagement se relit. */
  const [clubChanges, setClubChanges] = useState(0);
  const clubEvent = clubOpen ? (club.clubEvents.find((e) => e.id === clubOpen) ?? (clubSnapshot?.id === clubOpen ? clubSnapshot : null)) : null;
  const openGroup = groupOpen ? groups.find((g) => g.id === groupOpen) ?? null : null;
  /** Sorties où le membre connecté est DP (jetons) ; null tant qu'on ne les connaît pas (ou pas membre simple). */
  const dpEvents = dp.dpEvents;
  const isDp = dp.isDp;
  const canDp = isAdmin || (viewAs ? (viewAs.dpEvents?.length ?? 0) > 0 : isDp);
  /** Recherche des sorties DP incomplète (simple membre, ou membre vu « en tant que ») : à réessayer. */
  const dpUnchecked = viewAs ? viewAs.role === 'member' && viewAs.failed : dp.failed;
  /** « Réessayer » la recherche des sorties DP : la sienne, ou celle du membre vu « en tant que ». */
  const retryDp = () => (viewAs ? retryViewAs() : dp.retry());
  // Menu Plongée : Cours et Sites pour tous ; Gestion de sortie pour les admins, et le DP d'une sortie (DP, Météo).
  const manage = 'Gestion de sortie';
  const diveItems: HeaderMenuItem[] = [
    { icon: <GraduationCap className="w-4 h-4" />, label: 'Cours', onClick: () => goTo('cours') },
    { icon: <MapPin className="w-4 h-4" />, label: 'Sites de plongée', onClick: () => goTo('sites') },
    // Une liste d'inscrits illisible : on ne sait pas si le membre est DP, on le dit ici.
    ...(dpUnchecked ? [{ icon: <RefreshCw className="w-4 h-4" />, label: `${DP_SCAN_FAILED}, réessayer`, group: manage, captain: true, onClick: retryDp }] : []),
    ...(canDp
      ? [
          { icon: <ClipboardList className="w-4 h-4" />, label: 'DP', hint: 'Palanquées et fiches de sécurité', group: manage, captain: true, onClick: () => setPanel('dp') },
          { icon: <Wind className="w-4 h-4" />, label: 'Météo', hint: 'Vent, rafales, vagues, houle', group: manage, captain: true, onClick: () => setPanel('weather') },
        ]
      : []),
    ...(isAdmin ? [{ icon: <Package className="w-4 h-4" />, label: 'Matériel', hint: 'Gilets, combinaisons, bouteilles', group: manage, captain: true, onClick: () => setPanel('material') }] : []),
  ];
  const diveActive = isDiveScreen(tab) || panel === 'dp' || panel === 'weather' || panel === 'material';
  // Fiches de suivi de formation : admins et super-admins seulement (menu Admin), comme le serveur.
  // Lues seulement pour eux (un membre aurait un refus) ; « voir comme » un membre les cache (isAdmin).
  const training = useTraining(!!me && realRole !== 'member');
  const canTrain = isAdmin;
  // Sur ordinateur seulement : le menu du téléphone (onglet Profil) ne le propose pas.
  const docsItem: HeaderMenuItem = { icon: <FileWarning className="w-4 h-4" />, label: 'Gestion des adhésions', hint: 'HelloAsso, FFESSM, VPDive, relances', onClick: () => goTo('adhesions') };
  const adminItems: HeaderMenuItem[] = [
    { icon: <Users className="w-4 h-4" />, label: 'Gestion des membres', hint: realRole === 'superadmin' ? 'Rôles et doublons' : 'Doublons', onClick: () => setPanel('members') },
    docsItem,
    {
      icon: <BookOpenCheck className="w-4 h-4" />,
      label: 'Formations',
      hint: training.todo > 0 ? `${training.todo} séance${training.todo > 1 ? 's' : ''} à remplir` : 'Fiches de suivi',
      onClick: () => setPanel('training'),
    },
    { icon: <CalendarSync className="w-4 h-4" />, label: 'Agendas importés', hint: 'Google Agenda et autres', onClick: () => setPanel('feeds') },
    ...(realRole === 'superadmin'
      ? [{ icon: <BarChart3 className="w-4 h-4" />, label: 'Statistiques', hint: 'Sorties, plongeurs, niveaux, âges', onClick: () => setPanel('stats') }]
      : []),
  ];

  // Les autres écrans arrivent en tâche de fond, une fois l'agenda affiché : ceux que le rôle
  // permet d'ouvrir (l'administration et le menu DP seulement pour qui y a accès).
  useEffect(() => preloadScreens(screensFor(realRole, isDp)), [realRole, isDp]);

  // Photo du compte : les sessions enregistrées avant ce champ la relisent une fois sur VPDive.
  const sessionPicture = session.picture;
  useEffect(() => {
    if (sessionPicture !== undefined) return;
    vpdive.refreshPicture().then(setFetchedPicture, (e) => isSessionLost(e) || console.warn('Photo non lue :', e));
  }, [sessionPicture]);

  // Après une reconnexion (fenêtre ReconnectDialog), ce qui avait échoué faute de session est relu.
  const tokenSeen = useRef(session.token);
  useEffect(() => {
    if (tokenSeen.current === session.token) return;
    tokenSeen.current = session.token;
    void loadEvents();
    fetchMe();
  }, [session.token, loadEvents, fetchMe]);

  const displayName = `${session.firstName} ${session.lastName}`.trim() || session.email;
  const connected = !error && !isLoading;
  const vpdiveStatus = error ? 'VPDive injoignable' : connected ? 'VPDive connecté' : 'Synchronisation avec VPDive…';
  const closePanel = () => {
    setPanel(null);
    setDpEvent(null);
  };
  // Imprimer depuis le menu DP n'imprime que la fiche, pas l'agenda derrière.
  const printPanel = panel ? 'print:hidden' : '';

  return (
    // Fiche membre ouverte depuis n'importe quel nom : fiche complète pour un admin (rôle simulé compris).
    <MemberSheetProvider canOpen={canOpenMember(role)}>
    <PageTitleSlot value={titleSlot}>
    <div className="min-h-dvh text-ink flex flex-col font-sans">
      <SeaBackdrop />
      {/* Opaque : le contenu qui défile dessous ne se lit pas à travers. */}
      <header className={`sticky top-0 z-30 bg-bar text-on-bar border-b border-line ${printPanel}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-14 sm:h-16 gap-3">
            <a href="https://www.septentrion-env.com/" target="_blank" rel="noreferrer" className="shrink-0" title="septentrion-env.com">
              <Logo className="h-9 sm:h-12" />
            </a>
            <div ref={setTitleSlot} className="sm:hidden flex-1 min-w-0 flex" />

            {/* Ordinateur et tablette : les onglets dans l'en-tête, sauf Profil, déjà au menu du compte à droite.
                L'écran courant est la pilule de verre claire (tab-pill, d'après aria-current). */}
            <nav aria-label="Navigation" className="hidden sm:flex items-center gap-1">
              {/* Même ordre que la barre du bas : Plongée, un menu, juste après Agenda. */}
              {BAR.filter((t) => t.id !== 'profil').map(({ id, label }) =>
                id === 'plongee' ? (
                  <HeaderMenu key={id} tab icon={<Waves className="w-5 h-5" />} label={label} active={diveActive} items={diveItems} />
                ) : (
                  <button key={id} type="button" onClick={() => goTo(id)} aria-current={navOf(tab) === id ? 'page' : undefined} className="tab-pill px-3">
                    <TabIcon tab={id} picture={picture} name={displayName} />
                    <span className="hidden md:inline">{label}</span>
                    {id === 'messages' && unread > 0 && <UnreadBadge count={unread} onAccent={navOf(tab) === id} />}
                  </button>
                ),
              )}
            </nav>

            <div className="flex items-center gap-1 sm:gap-2 min-w-0">
              {/* État de VPDive : la couleur pour l'œil, le texte (caché) pour les lecteurs d'écran. */}
              <span title={vpdiveStatus} className="hidden lg:inline-flex items-center mr-1">
                <span aria-hidden className={`w-2 h-2 rounded-full ${error ? 'bg-danger' : connected ? 'bg-ok' : 'bg-line'}`} />
                <span className="sr-only">{vpdiveStatus}</span>
              </span>

              {/* Téléphone : le compte est dans l'onglet Profil. */}
              {/* Téléphone : le menu Admin est dans l'onglet Profil. */}
              {isAdmin && (
                <div className="hidden sm:block">
                  <HeaderMenu
                    icon={<Settings className="w-5 h-5" />}
                    label="Admin"
                    active={tab === 'adhesions' || panel === 'members' || panel === 'stats' || panel === 'training' || panel === 'feeds'}
                    items={adminItems}
                  />
                </div>
              )}
              <div className="hidden sm:block">
                <AccountMenu
                  name={displayName}
                  email={session.email}
                  picture={picture}
                  role={realRole}
                  onProfile={() => goTo('profil')}
                  onViewAs={startViewAs}
                  onLogout={onLogout}
                />
              </div>
            </div>
          </div>
        </div>
        {viewAs && (
          <div className="border-t border-warn/30 bg-warn-soft text-warn">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              <Eye className="w-4 h-4 shrink-0" />
              <span className="flex-1 min-w-0">
                Vous voyez le site comme <strong className="font-semibold">{viewAs.name}</strong>
                {/* Sa fiche, complète : seul un super-admin voit ce bandeau, quel que soit le rôle simulé. */}
                <MemberSheetButton member={{ uct: viewAs.uct, name: viewAs.name, picture: viewAs.picture, full: true }} size="sm" className="mx-0.5 -my-1 align-middle text-warn hover:text-warn hover:bg-surface/60" />{' '}
                · {ROLE_LABEL[viewAs.role]}
                {viewAs.role === 'member' &&
                  (viewAs.dpEvents === null
                    ? ` · recherche de ses sorties comme DP…${viewAs.progress ? ` ${viewAs.progress.done}/${viewAs.progress.total}` : ''}`
                    : viewAs.failed
                      ? ` · ${DP_SCAN_FAILED.charAt(0).toLowerCase()}${DP_SCAN_FAILED.slice(1)} (menu Plongée pour réessayer)`
                      : viewAs.dpEvents.length
                      ? ` · DP de ${viewAs.dpEvents.length} sortie${viewAs.dpEvents.length > 1 ? 's' : ''}`
                      : ' · DP d’aucune sortie à venir')}
                . Les inscriptions affichées restent les vôtres.
              </span>
              <button type="button" onClick={stopViewAs} className="btn sm:h-8 px-3 text-sm bg-surface border border-warn/40 text-warn hover:bg-raised">
                Revenir à mon compte
              </button>
            </div>
          </div>
        )}
      </header>

      <main className={`flex-1 pb-[calc(var(--tab-bar)_+_0.75rem_+_env(safe-area-inset-bottom))] sm:pb-0 ${printPanel}`}>
        {/* Un onglet en panne n'emporte pas l'appli : message à sa place, en-tête et onglets utilisables. */}
        <ErrorBoundary key={tab} where={`onglet ${tab}`}>
          <Suspense fallback={<GabianLoader className="py-16" />}>
            {tab === 'agenda' && (
              <StandardCalendar
                month={month}
                onMonthChange={setMonth}
                events={events}
                isLoading={isLoading}
                error={error}
                onRefresh={() => {
                  void loadEvents(true);
                  void club.reloadClub();
                }}
                onOpenEvent={openEvent}
                onPropose={me ? (day) => setEventForm({ event: null, day, groupId: null }) : undefined}
                pendingCount={club.pending.length}
                onReview={() => setReviewing(true)}
                onSubscribe={me ? () => setSubscribing(true) : undefined}
                failedFeeds={club.failed}
                clubError={club.clubError}
              />
            )}
            {tab === 'cours' && <PlaceholderView screen={tab} />}
            {tab === 'environnement' && <EnvironnementView onOpen={goTo} />}
            {tab === 'identification' && <IdentificationView onBack={() => goTo('environnement')} />}
            {tab === 'sites' && <SitesView />}
            {tab === 'adhesions' &&
              (me ? (
                <AdhesionsView me={{ uct: me.uct, name: displayName, picture: picture ?? '' }} />
              ) : meError ? (
                <Page>
                  <Failure text={meError} onRetry={retryMe} />
                </Page>
              ) : (
                <GabianLoader className="py-16" />
              ))}
            {tab === 'engagement' && (
              <EngagementView
                groups={club.groups}
                themes={club.themes}
                error={club.groupsError}
                me={meRef}
                admin={isAdmin}
                clubChanges={clubChanges}
                onRetry={() => void club.reloadGroups()}
                onOpen={(g) => setGroupOpen(g.id)}
                onOpenChat={openInMessages}
                onCreate={(theme) => setGroupForm({ group: null, theme })}
                superAdmin={role === 'superadmin'}
                onThemes={club.setThemes}
                onOpenEvent={(e) => {
                  setClubSnapshot(e);
                  setClubOpen(e.id);
                }}
              />
            )}
            {tab === 'messages' &&
              (me ? (
                <MessagesView
                  me={{ uct: me.uct, name: displayName, picture: picture ?? '' }}
                  admin={isAdmin}
                  onRead={refreshUnread}
                  openGroup={groupToOpen}
                  onGroupOpened={() => setGroupToOpen(null)}
                />
              ) : meError ? (
                <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 flex flex-wrap items-center gap-3 text-sm">
                  <span className="text-danger">{meError}</span>
                  <button type="button" onClick={retryMe} className="btn btn-quiet">
                    Réessayer
                  </button>
                </div>
              ) : (
                <GabianLoader className="py-16" />
              ))}
            {tab === 'profil' && (
              <ProfileView
                session={session}
                me={me}
                picture={picture}
                onPicture={setFetchedPicture}
                role={realRole}
                adminItems={isAdmin ? adminItems.filter((it) => it !== docsItem) : undefined}
                onViewAs={startViewAs}
                onLogout={onLogout}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Téléphone : la barre d'onglets en bas, à portée de pouce, flottante en verre marine */}
      <nav
        aria-label="Navigation"
        className={`sm:hidden fixed bottom-[calc(var(--tab-bar-gap)+env(safe-area-inset-bottom))] inset-x-(--tab-bar-gap) z-30 rounded-[22px] bg-band border border-line shadow-lift flex ${printPanel}`}
      >
        {BAR.map((t) => {
          const current = t.id === 'plongee' ? diveActive : navOf(tab) === t.id;
          return (
          <button
            key={t.id}
            type="button"
            onClick={() => (t.id === 'plongee' ? setDiveSheet(true) : goTo(t.id))}
            aria-current={current ? 'page' : undefined}
            aria-haspopup={t.id === 'plongee' ? 'dialog' : undefined}
            className={`relative flex-auto px-1 flex flex-col items-center justify-center gap-1 h-(--tab-bar-h) text-[0.6875rem] ${current ? 'text-on-band font-semibold' : 'text-on-band/65 font-medium'}`}
          >
            {/* L'écran courant : icône et libellé blancs, et un point rose dessous. */}
            <span className="relative inline-flex items-center justify-center w-8 h-7">
              <TabIcon tab={t.id} picture={picture} name={displayName} large />
              {t.id === 'messages' && unread > 0 && <UnreadBadge count={unread} floating />}
            </span>
            {/* Six onglets : les icônes seules ; le nom de l'onglet courant sous son icône. */}
            {current ? <span className="leading-none">{t.label}</span> : <span className="sr-only">{t.label}</span>}
            {current && <span aria-hidden className="absolute bottom-1.5 left-1/2 -translate-x-1/2 active-dot" />}
          </button>
          );
        })}
      </nav>
      {diveSheet && <MenuSheet label="Plongée" items={diveItems} onClose={() => setDiveSheet(false)} />}

      {/* Agenda participatif */}
      {reviewing && !clubEvent && (
        <ReviewDialog
          events={club.pending}
          onOpen={(e) => {
            setClubSnapshot(e);
            setClubOpen(e.id);
          }}
          onClose={() => setReviewing(false)}
        />
      )}
      {clubEvent && !eventForm && (
        <ClubEventDialog
          event={clubEvent}
          me={meRef}
          admin={isAdmin}
          groups={groups}
          onClose={() => setClubOpen(null)}
          onEdit={() => setEventForm({ event: clubEvent, day: null, groupId: clubEvent.groupId })}
          onChanged={() => {
            setClubChanges((n) => n + 1);
            void club.reloadClub();
          }}
        />
      )}
      {externalOpen && <ExternalEventDialog event={externalOpen} onClose={() => setExternalOpen(null)} />}
      {eventForm && (
        <EventForm
          event={eventForm.event}
          day={eventForm.day}
          groupId={eventForm.groupId}
          groups={formGroups}
          admin={isAdmin}
          onClose={() => setEventForm(null)}
          onSaved={(saved) => {
            setEventForm(null);
            if (saved) {
              // Ce qu'on vient de proposer s'ouvre : publié, ou en attente de validation.
              setClubSnapshot(saved);
              setClubOpen(saved.id);
            }
            setClubChanges((n) => n + 1);
            void club.reloadClub();
          }}
        />
      )}
      {subscribing && <SubscribeDialog onClose={() => setSubscribing(false)} />}

      {activeEvent && !panel && (
        <ErrorBoundary key={activeEvent.token} where="fiche de sortie" fallback={(e) => <PanelError error={e} onClose={() => setActiveEvent(null)} />}>
          <EventBookingModal
            event={activeEvent}
            onClose={() => setActiveEvent(null)}
            onChanged={() => void loadEvents()}
            onOpenPalanquees={
              canDp
                ? () => {
                    setDpEvent(activeEvent);
                    setActiveEvent(null);
                    setPanel('dp');
                  }
                : undefined
            }
          />
        </ErrorBoundary>
      )}

      {/* Un panneau en panne (ou introuvable après une mise en ligne) : message dans une fenêtre qu'on peut fermer. */}
      <ErrorBoundary key={panel ?? 'aucun'} where={`panneau ${panel ?? ''}`} fallback={(e) => <PanelError error={e} onClose={closePanel} />}>
        <Suspense fallback={<PanelFallback />}>
          {panel === 'dp' && canDp && (
            <DpPanel
              session={session}
              role={role}
              // Membre : ses sorties DP déjà trouvées ici, le menu DP ne relit pas les listes d'inscrits.
              dpEvents={viewAs && viewAs.role === 'member' ? (viewAs.dpEvents ?? []) : role === 'member' ? (dpEvents ?? []) : undefined}
              initialEvent={dpEvent}
              onClose={closePanel}
            />
          )}
          {panel === 'members' && isAdmin && me && <MembersPanel me={{ ...me, role }} onClose={() => setPanel(null)} />}
          {panel === 'weather' && canDp && <WeatherPanel onClose={() => setPanel(null)} />}
          {panel === 'material' && isAdmin && <MaterialPanel onClose={() => setPanel(null)} />}
          {panel === 'stats' && realRole === 'superadmin' && <StatsPanel onClose={() => setPanel(null)} />}
          {panel === 'training' && canTrain && (
            <TrainingPanel
              onClose={() => {
                setPanel(null);
                // Des séances ont pu être remplies : le compteur du menu est relu.
                training.refreshTraining();
              }}
            />
          )}
          {panel === 'feeds' && isAdmin && <CalendarFeedsPanel onClose={() => setPanel(null)} onChanged={() => void club.reloadClub()} />}
          {openGroup && !groupForm && !eventForm && !clubEvent && (
            <GroupDialog
              group={openGroup}
              themeCover={club.themes?.find((t) => t.id === openGroup.themeId)?.cover ?? null}
              me={meRef}
              admin={isAdmin}
              onClose={() => setGroupOpen(null)}
              onGroups={club.setGroups}
              onEdit={() => setGroupForm({ group: openGroup })}
              onPropose={() => setEventForm({ event: null, day: null, groupId: openGroup.id })}
              onOpenEvent={(e) => {
                setClubSnapshot(e);
                setClubOpen(e.id);
              }}
              onDiscuss={() => {
                setGroupOpen(null);
                openInMessages(openGroup.id);
              }}
            />
          )}
          {groupForm && (
            <GroupForm
              group={groupForm.group}
              theme={groupForm.theme}
              onClose={() => setGroupForm(null)}
              onSaved={(list, id) => {
                club.setGroups(list);
                setGroupForm(null);
                setGroupOpen(id);
              }}
            />
          )}
        </Suspense>
      </ErrorBoundary>

    </div>
    </PageTitleSlot>
    </MemberSheetProvider>
  );
}

/** Le temps qu'un panneau arrive : le même voile que lui, pour que l'ouverture ne saute pas. */
function PanelFallback() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim">
      <div className="bg-sheet rounded-2xl px-8">
        <GabianLoader className="py-6" />
      </div>
    </div>
  );
}

/** La barre du bas (téléphone) : les onglets, et Plongée, qui ouvre son menu en panneau. */
const BAR: { id: NavId | 'plongee'; label: string }[] = NAV.flatMap((t) => (t.id === 'agenda' ? [t, { id: 'plongee' as const, label: 'Plongée' }] : [t]));

function TabIcon({ tab, picture, name, large }: { tab: NavId | 'plongee'; picture?: string; name: string; large?: boolean }) {
  const cls = large ? 'w-6 h-6' : 'w-5 h-5';
  if (tab === 'agenda') return <CalendarDays className={cls} />;
  if (tab === 'plongee') return <Waves className={cls} />;
  if (tab === 'environnement') return <Gorgon className={cls} />;
  if (tab === 'engagement') return <Handshake className={cls} />;
  if (tab === 'messages') return <MessageCircle className={cls} />;
  // Profil : la photo du membre quand VPDive en a une.
  return picture ? <Avatar name={name} picture={picture} size="sm" className={large ? 'w-6 h-6' : 'w-5 h-5'} /> : <UserRound className={cls} />;
}

/** Compteur de non-lus : rose, ou blanc sur la pilule claire de l'onglet courant. */
function UnreadBadge({ count, floating, onAccent }: { count: number; floating?: boolean; onAccent?: boolean }) {
  return (
    <CountBadge
      count={count}
      max={9}
      size="sm"
      tone={onAccent ? 'surface' : 'fill'}
      label={`${count} non lu${count > 1 ? 's' : ''}`}
      className={floating ? 'absolute -top-1.5 -right-2.5 ring-2 ring-canvas' : ''}
    />
  );
}
