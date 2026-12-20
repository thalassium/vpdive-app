import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, ChevronRight, ClipboardList, HandHelping, Lock, Plus, RefreshCw, Trash2, Users, X } from 'lucide-react';
import { vpdive, SessionExpiredError, type CalendarEvent, type MemberMatch, type Session } from '../../services/vpdive';
import { ymd, MONTHS, MONTHS_SHORT, weekdayShort } from '../../lib/dates';
import { dpWindow } from '../../services/dpEvents';
import type { AppRole } from '../../services/appApi';
import {
  addedMemberId,
  defaultRoles,
  headerFromRoles,
  nextDive,
  parseDepth,
  setGuideNote,
  toggleDiving,
  withGuests,
  type AddedMember,
  type Dive,
  type DiveRole,
  type OutingDoc,
} from '../../lib/outing';
import type { OutingSession, SaveState } from '../../lib/outingSession';
import { useOutingSession, useOutingState } from '../../hooks/useOutingSession';
import { setDepth } from '../../lib/palanqueeEdit';
import { PalanqueesEditor } from './palanquees/PalanqueesEditor';
import { SafetySheet } from './SafetySheet';
import { VolunteersPanel } from './VolunteersPanel';
import { useConfirm } from '../../hooks/useConfirm';
import { Tab, TabList, TabPanel } from '../Tabs';
import { GabianLoader } from '../Gabian';
import { message } from '../../lib/errors';
import { Dialog, DialogHeader } from '../Dialog';
import { OutingRosterContext } from '../member/sheetContext';

interface Props {
  session: Session;
  role: AppRole;
  /**
   * Membre non admin : les sorties où il est DP (jetons) ; en « Voir en tant
   * que », celles du membre simulé. Absent pour un admin (toutes les sorties).
   */
  dpEvents?: string[];
  /** Opened from an outing's sheet: go straight to it. */
  initialEvent?: CalendarEvent | null;
  onClose: () => void;
  onSessionLost: (e: unknown) => boolean;
}

/**
 * Menu DP : les sorties (celle du jour ou la prochaine en premier), puis pour
 * la sortie choisie ses plongées, leurs palanquées et la fiche de sécurité,
 * et les bénévoles de la journée.
 * Admins : toutes les sorties. DP : celles où VPDive l'inscrit « Directeur de plongée ».
 */
export function DpPanel({ session, role, dpEvents, initialEvent, onClose, onSessionLost }: Props) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CalendarEvent | null>(initialEvent ?? null);
  /** La sortie ouverte : ce qui reste s'enregistre en la quittant. */
  const outing = useOutingSession(selected, session, onSessionLost);
  /** La prochaine sortie a déjà été ouverte d'office (pas à chaque relecture de la liste). */
  const autoOpened = useRef(false);

  /** Lit les sorties du DP ; la liste est posée par les rappels de la promesse. */
  const fetchList = useCallback(() => {
    const read = async () => {
      const [from, to] = dpWindow();
      let list = await vpdive.fetchEvents(from, to);
      // Pas admin : seulement les sorties où l'on est DP (repérées par l'appli, services/dpEvents.ts).
      if (role === 'member') list = list.filter((e) => (dpEvents ?? []).includes(e.token));
      return list;
    };
    return read().then(
      (list) => {
        setEvents(list);
        // À l'ouverture, la prochaine sortie (aujourd'hui compris) s'ouvre d'office ; une seule fois.
        if (autoOpened.current) return;
        autoOpened.current = true;
        const today = ymd(new Date());
        const next = list.filter((e) => ymd(new Date(e.start)) >= today).sort((x, y) => x.start.localeCompare(y.start))[0];
        if (next) setSelected((current) => current ?? next);
      },
      (e: unknown) => {
        if (onSessionLost(e)) return;
        setListError(message(e));
      },
    );
  }, [role, dpEvents, onSessionLost]);
  /** « Réessayer » : l'erreur s'efface, la liste est relue. */
  const loadList = () => {
    setListError(null);
    void fetchList();
  };

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  /**
   * Quitter la sortie ouverte (fermer, revenir à la liste, en choisir une autre) :
   * ce qui reste part d'abord ; si l'enregistrement échoue, on demande. La
   * saisie non enregistrée reste en brouillon sur l'appareil.
   */
  const { confirm, confirmDialog } = useConfirm();
  const leave = useCallback(
    async (then: () => void) => {
      const saved = outing ? await outing.close() : 'saved';
      if (
        saved === 'unsaved' &&
        !(await confirm({
          title: 'Quitter quand même ?',
          message: 'Des modifications ne sont pas enregistrées. Elles restent en brouillon sur cet appareil.',
          confirmLabel: 'Quitter',
          cancelLabel: 'Rester',
        }))
      )
        return;
      then();
    },
    [confirm, outing],
  );
  const close = useCallback(() => leave(onClose), [leave, onClose]);
  const select = useCallback(
    (e: CalendarEvent) => {
      if (e.token === selected?.token) return;
      void leave(() => setSelected(e));
    },
    [leave, selected],
  );

  // Aujourd'hui et à venir d'abord (la plus proche en tête), puis les passées, la plus récente d'abord.
  const { upcoming, past } = useMemo(() => {
    const today = ymd(new Date());
    const all = events ?? [];
    return {
      upcoming: all.filter((e) => ymd(new Date(e.start)) >= today).sort((a, b) => a.start.localeCompare(b.start)),
      past: all.filter((e) => ymd(new Date(e.start)) < today).sort((a, b) => b.start.localeCompare(a.start)),
    };
  }, [events]);

  return (
    <>
      <Dialog
        label="dp"
        onClose={() => void close()}
        onBackdrop={null}
        titleId="dp-title"
        className="sm:max-w-6xl h-dvh sm:h-[94vh] print:h-auto print:shadow-none print:overflow-visible"
        backdropClassName="print:static print:bg-white print:p-0"
      >
        <DialogHeader
          titleId="dp-title"
          className="print:hidden"
          before={
            selected && (
              <button onClick={() => void leave(() => setSelected(null))} aria-label="Toutes les sorties" className="icon-btn lg:hidden -ml-2">
                <ArrowLeft className="w-5 h-5" />
              </button>
            )
          }
          icon={<ClipboardList className="w-6 h-6 text-brand shrink-0" />}
          title={
            <>
              {/* Sur téléphone, le libellé du menu : le titre complet passerait sur deux lignes. */}
              <span className="sm:hidden">DP</span>
              <span className="hidden sm:inline">Directeur de plongée</span>
            </>
          }
          onClose={() => void close()}
        />

        <div className="flex-1 min-h-0 flex">
          {/* Sorties */}
          <aside className={`${selected ? 'hidden lg:flex' : 'flex'} flex-col w-full lg:w-80 shrink-0 border-r border-line overflow-y-auto print:hidden`}>
            {!events && !listError && <GabianLoader label="Chargement des sorties…" />}
            {listError && (
              <div role="alert" className="m-4 p-4 rounded-2xl bg-danger-soft text-danger text-base">
                {listError}{' '}
                <button onClick={loadList} className="font-semibold underline">
                  Réessayer
                </button>
              </div>
            )}
            {events && events.length === 0 && (
              <p className="p-6 text-muted">
                {role === 'member' ? 'Vous n’êtes directeur de plongée d’aucune sortie dans les semaines qui viennent.' : 'Aucune sortie dans les semaines qui viennent.'}
              </p>
            )}
            {upcoming.length > 0 && <ListGroup label="Aujourd’hui et à venir" events={upcoming} selected={selected} onSelect={select} />}
            {past.length > 0 && <ListGroup label="Passées" events={past} selected={selected} onSelect={select} />}
          </aside>

          {/* Sortie choisie */}
          <main className={`${selected ? 'flex' : 'hidden lg:flex'} flex-1 min-w-0 flex-col overflow-y-auto overscroll-contain bg-canvas print:bg-white print:overflow-visible`}>
            {selected && outing ? (
              <OutingWorkspace key={selected.token} event={selected} session={session} isAdmin={role !== 'member'} outing={outing} />
            ) : null}
          </main>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  );
}

/** « Sam. 14 Oct » */
const shortDate = (d: Date) => `${weekdayShort(d)} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;

/** Sorties d'une section (à venir / passées), avec un séparateur par mois. */
function ListGroup({ label, events, selected, onSelect }: { label: string; events: CalendarEvent[]; selected: CalendarEvent | null; onSelect: (e: CalendarEvent) => void }) {
  const today = ymd(new Date());
  const months: { key: string; title: string; list: CalendarEvent[] }[] = [];
  for (const e of events) {
    const d = new Date(e.start);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (months.at(-1)?.key !== key) months.push({ key, title: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, list: [] });
    months.at(-1)!.list.push(e);
  }
  return (
    <section className="py-2">
      <h3 className="sticky top-0 z-10 bg-surface px-4 pt-2 pb-1 label">{label}</h3>
      {months.map((m) => (
        <div key={m.key}>
          <div className="flex items-center gap-2 px-4 pt-3 pb-1.5">
            <h4 className="label">{m.title}</h4>
            <span aria-hidden className="flex-1 h-px bg-line" />
          </div>
          <ul>
            {m.list.map((e) => {
              const d = new Date(e.start);
              const active = selected?.token === e.token;
              const isToday = ymd(d) === today;
              return (
                <li key={e.token}>
                  <button
                    onClick={() => onSelect(e)}
                    className={`w-full text-left pl-3 pr-4 py-2.5 flex items-center gap-3 border-l-4 transition-colors ${active ? 'bg-accent-soft border-accent' : 'border-transparent hover:bg-raised'}`}
                  >
                    <span className="w-[5.75rem] shrink-0 whitespace-nowrap">
                      <span className="block text-sm font-bold tabular-nums text-brand">{shortDate(d)}</span>
                      <span className="block text-sm text-muted tabular-nums">
                        {isToday ? (
                          <span className="alpha inline-block bg-fill text-on-fill pl-1.5 text-xs font-semibold">Aujourd’hui</span>
                        ) : e.allDay ? (
                          'Journée'
                        ) : (
                          d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                        )}
                      </span>
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-base font-semibold text-ink truncate">{e.title}</span>
                      <span className="block text-sm text-muted">
                        {e.registeredCount} inscrit{e.registeredCount > 1 ? 's' : ''}
                        {isToday && !e.allDay && ` · ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`}
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-muted shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

function OutingWorkspace({
  event,
  session,
  isAdmin,
  outing,
}: {
  event: CalendarEvent;
  session: Session;
  /** Admin : peut inscrire quelqu'un de la liste d'attente et désinscrire (routes d'admin de VPDive). */
  isAdmin: boolean;
  outing: OutingSession;
}) {
  const token = event.token;
  const { doc, roster, lock, saveState, conflict, draftOffer, notice, loadError, departed, loads } = useOutingState(outing);
  const [diveId, setDiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<'palanquees' | 'fiche'>('palanquees');
  /** Une plongée de la sortie, ou l'écran des bénévoles (commun à toute la journée). */
  const [view, setView] = useState<'dive' | 'benevoles'>('dive');
  /** Sortie (re)chargée : on revient à la première plongée, sur sa fiche si elle est validée. */
  const [shownLoad, setShownLoad] = useState(0);
  if (loads !== shownLoad) {
    setShownLoad(loads);
    const first = doc?.dives[0];
    setDiveId(first?.id ?? null);
    setView('dive');
    setTab(first?.validated ? 'fiche' : 'palanquees');
  }
  const { confirm, confirmDialog } = useConfirm();
  const tabsId = useId();
  const me = `${session.firstName} ${session.lastName}`.trim() || session.email;

  /** Un autre tient la main : la fiche est en lecture seule. */
  const other = lock && !lock.mine ? lock : null;

  const update = outing.edit;
  /** La plongée affichée modifiée (la choisie, ou la première si elle n'est plus dans la fiche). */
  const updateDive = (fn: (d: Dive) => Dive) => outing.editDive(diveId, fn);

  /** Inscrits VPDive, membres ajoutés et plongeurs hors VPDive : tout l'écran les traite pareil. */
  const guests = doc?.guests;
  const members = doc?.members;
  const people = useMemo(() => (roster ? withGuests(roster, { guests, members }) : null), [roster, guests, members]);
  /** Les mêmes, par identifiant : l'icône « fiche » à côté d'un nom y trouve le membre (fiche « plongée » d'un DP non admin). */
  const peopleById = useMemo(() => new Map((people ?? []).map((r) => [r.id, r])), [people]);

  /** L'identifiant d'inscription que VPDive attend pour ses routes d'admin. */
  const socketOf = (id: string, name: string) => {
    const socket = outing.getState().roster?.find((r) => r.id === id)?.socket;
    if (!socket) throw new Error(`Inscription de ${name} introuvable sur VPDive : rechargez la sortie.`);
    return socket;
  };

  /**
   * Désinscrit quelqu'un de la sortie sur VPDive, puis relit la liste pour s'en
   * assurer. Il reste affiché barré (`unregistered`) tant qu'il ne s'est pas réinscrit.
   */
  const unregister = async (person: { id: string; name: string; instructor: boolean }) => {
    await outing.holdLease();
    await vpdive.deleteRegistration(token, socketOf(person.id, person.name));
    const fresh = await vpdive.fetchRoster(token);
    if (fresh.some((r) => r.id === person.id)) throw new Error(`VPDive n’a pas désinscrit ${person.name}.`);
    outing.setRoster(fresh);
    // Plus décoché : s'il se réinscrit, il revient comme tout nouvel inscrit.
    update((d) => ({
      ...d,
      settings: toggleDiving(d.settings, person.id, true),
      unregistered: [...(d.unregistered ?? []).filter((u) => u.id !== person.id), { ...person, by: me, at: new Date().toISOString() }],
    }));
  };

  /** Liste d'attente → inscrit sur VPDive (même au-delà de la jauge), puis coché « plonge ». */
  const promote = async (person: { id: string; name: string }) => {
    await outing.holdLease();
    await vpdive.switchWaitingList(token, socketOf(person.id, person.name));
    const fresh = await vpdive.fetchRoster(token);
    const now = fresh.find((r) => r.id === person.id);
    if (!now || now.waitingList) throw new Error(`VPDive n’a pas inscrit ${person.name}.`);
    outing.setRoster(fresh);
    update((d) => ({ ...d, settings: toggleDiving(d.settings, person.id, true) }));
  };

  /**
   * Ajoute un membre VPDive qui ne s'est pas inscrit (DP, pilote, sécu désignés),
   * avec les rôles choisis. Ses niveaux viennent de sa fiche ; il ne plonge pas
   * tant qu'on ne le coche pas. Rien n'est inscrit sur VPDive.
   */
  const addMember = async (m: MemberMatch, chosen: DiveRole[]) => {
    await outing.holdLease();
    const existing = people?.find((r) => r.uct === m.id);
    let id = existing?.id ?? addedMemberId(m.id);
    let added: AddedMember | null = null;
    if (!existing) {
      const profile = await vpdive.memberProfile(m.id).catch((e) => {
        if (e instanceof SessionExpiredError) throw e;
        return null;
      });
      added = { id, uct: m.id, name: m.name, picture: m.picture, levels: profile?.labels ?? [], display: profile ? [...profile.teaching, ...profile.levels] : [] };
    }
    id = added?.id ?? id;
    update((d) => {
      const r = outing.getState().roster ?? [];
      const list = added ? withGuests(r, { ...d, members: [...(d.members ?? []), added] }) : withGuests(r, d);
      let roles = d.roles ?? defaultRoles(r);
      const header = { ...d.header };
      for (const role of chosen) {
        if (!(roles[role] ?? []).includes(id)) roles = { ...roles, [role]: [...(roles[role] ?? []), id] };
        Object.assign(header, headerFromRoles(list, roles, role));
      }
      return {
        ...d,
        roles,
        header,
        ...(added ? { members: [...(d.members ?? []), added], settings: toggleDiving(d.settings, id, false) } : {}),
      };
    });
  };


  if (loadError) {
    return (
      <div role="alert" className="m-5 p-4 rounded-2xl bg-danger-soft text-danger text-base flex items-start gap-2.5">
        <AlertTriangle className="w-5 h-5 shrink-0" />
        <div className="flex-1">
          <span className="font-semibold block">Sortie indisponible</span>
          {loadError}
        </div>
        <button type="button" onClick={() => void outing.load()} className="inline-flex items-center gap-1 max-sm:min-h-11 font-semibold underline">
          <RefreshCw className="w-4 h-4" /> Réessayer
        </button>
      </div>
    );
  }
  if (!doc || !roster || !people) return <GabianLoader label="Chargement de la sortie…" className="m-auto" />;

  const dive = doc.dives.find((d) => d.id === diveId) ?? doc.dives[0]!;
  const readOnly = !!other;
  /** L'onglet affiché : la fiche seulement une fois les palanquées validées. */
  const shown = tab === 'palanquees' || !dive.validated || !dive.plan ? 'palanquees' : 'fiche';
  const tabId = (t: 'palanquees' | 'fiche') => `${tabsId}-tab-${t}`;
  const panelId = (t: 'palanquees' | 'fiche') => `${tabsId}-panel-${t}`;

  return (
    <OutingRosterContext.Provider value={peopleById}>
    <div className="px-5 sm:px-6 py-5 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div className="min-w-0">
          <h3 className="text-xl font-semibold text-brand leading-snug">{event.title}</h3>
          <p className="text-sm text-muted first-letter:uppercase">
            {new Date(event.start).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
            {event.location && ` · ${event.location}`} · {roster.length} inscrit{roster.length > 1 ? 's' : ''}
            {people.length > roster.length && ` · ${people.length - roster.length} hors VPDive`}
          </p>
        </div>
        <SaveBadge state={saveState} doc={doc} onRetry={() => void outing.flush()} />
      </header>

      {other && (
        <div role="status" className="p-4 rounded-2xl bg-tint text-brand text-base flex flex-wrap items-center gap-3 print:hidden">
          <Lock className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0">
            <strong className="font-semibold">
              En cours de modification par {other.uct === session.traceability ? 'vous, sur un autre appareil ou un autre onglet,' : other.name} depuis {hhmm(other.since)}.
            </strong>{' '}
            Lecture seule : la fiche se met à jour toute seule et redevient modifiable dès qu’elle est libre.
          </span>
          {other.uct === session.traceability && (
            <button
              type="button"
              onClick={() => void outing.takeOver()}
              className="btn btn-quiet sm:h-9 text-sm"
            >
              Prendre la main ici
            </button>
          )}
        </div>
      )}

      {notice && (
        <div role="status" className="p-4 rounded-2xl bg-warn-soft text-warn text-base flex flex-wrap items-center gap-3 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0">{notice}</span>
          <button type="button" onClick={outing.dismissNotice} aria-label="Fermer" className="icon-btn sm:w-9 sm:h-9">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {draftOffer && (
        <div role="alert" className="p-4 rounded-2xl bg-warn-soft text-warn text-base flex flex-wrap items-center gap-3 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0">
            Une saisie non enregistrée du {dateTime(draftOffer.at)} existe sur cet appareil : la reprendre, ou l’abandonner (modifier la fiche l’abandonne aussi).
          </span>
          <button type="button" onClick={() => void outing.resumeDraft()} disabled={readOnly} className="btn btn-quiet sm:h-9 text-sm border-warn/40 text-warn">
            La reprendre
          </button>
          <button
            type="button"
            onClick={outing.dropDraft}
            className="btn btn-quiet sm:h-9 text-sm"
          >
            L’abandonner
          </button>
        </div>
      )}

      {saveState === 'conflict' && (
        <div role="alert" className="p-4 rounded-2xl bg-warn-soft text-warn text-base flex flex-wrap items-center gap-3 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0">
            {conflict?.updatedBy ?? 'Quelqu’un'} a enregistré cette sortie
            {conflict?.updatedAt ? ` le ${dateTime(conflict.updatedAt)}` : ''} pendant que vous la modifiiez. Vos derniers changements ne sont pas enregistrés : gardez sa version ou la vôtre.
          </span>
          <button
            type="button"
            onClick={() => void outing.keepTheirs()}
            className="btn btn-quiet sm:h-9 text-sm border-warn/40 text-warn"
          >
            Charger sa version
          </button>
          <button
            type="button"
            onClick={async () => {
              if (
                !(await confirm({
                  title: `Écraser la version de ${conflict?.updatedBy ?? 'l’autre personne'} ?`,
                  message: 'Votre version la remplace : ses changements seront perdus.',
                  confirmLabel: 'Écraser',
                  danger: true,
                }))
              )
                return;
              void outing.overwrite();
            }}
            className="btn btn-quiet sm:h-9 text-sm"
          >
            Écraser avec ma version
          </button>
        </div>
      )}

      {(departed.gone.length > 0 || departed.waitlisted.length > 0) && (
        <div role="alert" className="p-4 rounded-2xl bg-warn-soft text-warn text-base flex flex-wrap items-center gap-3 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span className="flex-1 min-w-0">
            {departed.gone.length > 0 && `${departed.gone.length > 1 ? 'Désinscrits' : 'Désinscrit'} depuis la composition : ${departed.gone.join(', ')}. `}
            {departed.waitlisted.length > 0 && `${departed.waitlisted.length > 1 ? 'Passés' : 'Passé'} en liste d’attente : ${departed.waitlisted.join(', ')}. `}
            {departed.gone.length + departed.waitlisted.length > 1 ? 'Retirés' : 'Retiré'} des palanquées, à revoir.
          </span>
          <button type="button" onClick={outing.dismissDeparted} aria-label="Fermer" className="icon-btn sm:w-9 sm:h-9">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Une seule barre : les plongées, les bénévoles, puis les onglets de la plongée ouverte. */}
      <nav className="flex flex-wrap items-center gap-2 print:hidden" aria-label="Plongées">
        {doc.dives.map((d) => (
          <button
            key={d.id}
            onClick={() => {
              setDiveId(d.id);
              setView('dive');
              setTab(d.validated ? 'fiche' : 'palanquees');
            }}
            aria-pressed={view === 'dive' && d.id === dive.id}
            className={`btn btn-quiet sm:h-9 text-sm ${view === 'dive' && d.id === dive.id ? PRESSED : ''}`}
          >
            {d.validated && <Lock className="w-3.5 h-3.5" />}
            {d.label}
          </button>
        ))}
        {!readOnly && (
          <button
            onClick={() => {
              const added = nextDive(doc);
              update((d) => ({ ...d, dives: [...d.dives, added] }));
              setDiveId(added.id);
              setView('dive');
              setTab('palanquees');
            }}
            aria-label="Ajouter une plongée"
            title="Ajouter une plongée"
            className="btn btn-quiet sm:h-9 text-sm border-dashed max-sm:w-11 max-sm:px-0"
          >
            <Plus className="w-4 h-4" />
            <span className="max-sm:hidden">Plongée</span>
          </button>
        )}
        <span className="w-px h-6 bg-line mx-1 max-sm:hidden" aria-hidden />
        <button
          onClick={() => setView('benevoles')}
          aria-pressed={view === 'benevoles'}
          aria-label="Bénévoles"
          title="Bénévoles"
          className={`btn btn-quiet sm:h-9 text-sm max-sm:w-11 max-sm:px-0 ${view === 'benevoles' ? PRESSED : ''}`}
        >
          <HandHelping className="w-4 h-4" />
          <span className="max-sm:hidden">Bénévoles</span>
        </button>
        {view === 'dive' && (
          <>
            <span className="w-px h-6 bg-line mx-1 max-sm:hidden" aria-hidden />
            <TabList label={dive.label} className="flex gap-1.5">
              <TabButton id={tabId('palanquees')} controls={panelId('palanquees')} active={shown === 'palanquees'} onClick={() => setTab('palanquees')} icon={<Users className="w-4 h-4" />}>
                Palanquées
              </TabButton>
              <TabButton
                id={tabId('fiche')}
                controls={panelId('fiche')}
                active={shown === 'fiche'}
                disabled={!dive.validated}
                onClick={() => setTab('fiche')}
                icon={dive.validated ? <ClipboardList className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              >
                Fiche<span className="max-sm:hidden"> de sécurité</span>
              </TabButton>
            </TabList>
          </>
        )}
        {view === 'dive' && doc.dives.length > 1 && !readOnly && (
          <button
            onClick={async () => {
              if (!(await confirm({ title: `Supprimer « ${dive.label} » ?`, message: 'Sa fiche de sécurité sera supprimée aussi.', confirmLabel: 'Supprimer', danger: true }))) return;
              // Relue après la question : la fiche a pu changer pendant qu'elle était ouverte.
              const rest = (outing.getState().doc ?? doc).dives.filter((d) => d.id !== dive.id);
              if (!rest.length) return;
              update((d) => ({ ...d, dives: d.dives.filter((x) => x.id !== dive.id) }));
              setDiveId(rest[0]!.id);
            }}
            aria-label={`Supprimer ${dive.label}`}
            title={`Supprimer ${dive.label}`}
            className="icon-btn ml-auto sm:w-9 sm:h-9 hover:text-danger hover:bg-danger-soft"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </nav>

      {view === 'benevoles' ? (
        <fieldset disabled={readOnly} className="min-w-0">
          <VolunteersPanel roster={people} volunteers={doc.volunteers ?? {}} onChange={(volunteers) => update((d) => ({ ...d, volunteers }))} />
        </fieldset>
      ) : (
        <>
        <TabPanel id={panelId(shown)} labelledBy={tabId(shown)}>
        {shown === 'palanquees' ? (
          <PalanqueesEditor
            title={event.title}
            roster={people}
            doc={doc}
            dive={dive}
            readOnly={readOnly}
            onSettings={(settings) => update((d) => ({ ...d, settings }))}
            // Le rôle changé remplit son champ de l'en-tête de la fiche ; les deux autres gardent ce qui y est écrit (pilote extérieur…).
            onRoles={(roles, role) => update((d) => ({ ...d, roles, header: { ...d.header, ...headerFromRoles(people, roles, role) } }))}
            onPlan={(plan) => updateDive((d) => ({ ...d, plan }))}
            onValidate={() => {
              // Qui et quand : posés par le serveur à l'enregistrement.
              updateDive((d) => ({ ...d, validated: { by: me, at: new Date().toISOString() } }));
              setTab('fiche');
            }}
            onReopen={() => updateDive((d) => ({ ...d, validated: null }))}
            onNote={(guideId, text) => updateDive((d) => setGuideNote(d, guideId, text, me))}
            onGuests={(list) => update((d) => ({ ...d, guests: list }))}
            onMembers={(list) => update((d) => ({ ...d, members: list }))}
            onUnregister={isAdmin ? unregister : undefined}
            onPromote={isAdmin ? promote : undefined}
            onAddMember={addMember}
          />
        ) : (
          <SafetySheet
            title={event.title}
            doc={doc}
            dive={dive}
            readOnly={readOnly}
            onHeader={(header) => update((d) => ({ ...d, header }))}
            // La profondeur prévue est aussi celle de la palanquée : elle est contrôlée contre sa prérogative.
            onSheet={(id, sheet) =>
              updateDive((d) => ({
                ...d,
                sheets: { ...d.sheets, [id]: sheet },
                plan: d.plan && sheet.planned.depth !== (d.sheets[id]?.planned.depth ?? '') ? setDepth(d.plan, id, parseDepth(sheet.planned.depth)) : d.plan,
              }))
            }
            onGas={(id, gas) => updateDive((d) => ({ ...d, gas: { ...d.gas, [id]: gas } }))}
          />
        )}
        </TabPanel>
        </>
      )}
      {confirmDialog}
    </div>
    </OutingRosterContext.Provider>
  );
}

/** Plongée ou Bénévoles choisi : la pilule marine de l'emplacement courant, sur un bouton à bord. */
const PRESSED = 'bg-accent hover:bg-accent text-on-accent border-accent font-bold';

function TabButton({
  id,
  controls,
  active,
  disabled,
  onClick,
  icon,
  children,
}: {
  id: string;
  controls: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Tab
      id={id}
      controls={controls}
      selected={active}
      disabled={disabled}
      onSelect={onClick}
      title={disabled ? 'Validez d’abord les palanquées' : undefined}
      className="px-4"
    >
      {icon}
      {children}
    </Tab>
  );
}

function SaveBadge({ state, doc, onRetry }: { state: SaveState; doc: OutingDoc; onRetry: () => void }) {
  if (state === 'error') {
    return (
      <button onClick={onRetry} className="inline-flex items-center gap-1.5 max-sm:min-h-11 text-sm font-semibold text-danger">
        <AlertTriangle className="w-4 h-4" /> Non enregistré · réessayer
      </button>
    );
  }
  if (state === 'pending' || state === 'saving') return <span className="text-sm text-muted">Enregistrement…</span>;
  if (state === 'conflict') return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-muted" title={doc.updatedAt ? `Par ${doc.updatedBy}` : undefined}>
      <Check className="w-4 h-4 text-ok" />
      {doc.updatedAt
        ? `Enregistré · ${new Date(doc.updatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}${doc.updatedBy ? ` par ${doc.updatedBy}` : ''}`
        : 'Rien d’enregistré pour l’instant'}
    </span>
  );
}
