import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarEvent } from '../services/vpdive';
import { communityApi, type ClubEvent, type ExternalEvent, type ThemeInfo, type WorkGroup } from '../services/communityApi';
import { setThemeNames } from '../lib/themes';
import { clubToCalendar, externalToCalendar, outingItems } from '../lib/clubAgenda';
import { gridRange } from '../lib/agenda';
import { ymd } from '../lib/dates';
import { message } from '../lib/errors';
import { isSessionLost } from '../services/vpdive';

/**
 * L'agenda participatif autour des sorties VPDive : événements proposés dans
 * l'appli, agendas importés (Google…), groupes de travail. Le tout fusionné
 * avec les sorties pour l'écran Agenda.
 *
 * Envoie aussi au serveur les sorties VPDive où le membre est inscrit, pour son
 * flux d'abonnement « Mes événements » (à chaque mois relu, si la liste a changé).
 */
export function useClubAgenda(
  month: Date,
  vpdive: { events: CalendarEvent[]; loadedRange: [string, string] | null },
  me: { uct: string } | null,
  admin: boolean,
) {
  const [clubEvents, setClubEvents] = useState<ClubEvent[]>([]);
  const [external, setExternal] = useState<ExternalEvent[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [clubError, setClubError] = useState<string | null>(null);
  const [groups, setGroups] = useState<WorkGroup[] | null>(null);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [themes, setThemeList] = useState<ThemeInfo[] | null>(null);
  /** Thèmes relus : leurs noms choisis valent pour toute l'appli (lib/themes.ts). */
  const setThemes = useCallback((list: ThemeInfo[]) => {
    setThemeNames(list);
    setThemeList(list);
  }, []);
  const loadId = useRef(0);
  const meUct = me?.uct ?? '';

  const reloadClub = useCallback(async () => {
    if (!meUct) return;
    const id = ++loadId.current;
    const [start, end] = gridRange(month);
    try {
      const r = await communityApi.events(ymd(start), ymd(end));
      if (id !== loadId.current) return;
      setClubEvents(r.events);
      setExternal(r.external);
      setFailed(r.failed);
      setClubError(null);
    } catch (e) {
      if (id !== loadId.current || isSessionLost(e)) return;
      setClubError(message(e));
    }
  }, [month, meUct]);

  const reloadGroups = useCallback(async () => {
    if (!meUct) return;
    try {
      const [g, t] = await Promise.all([communityApi.groups(), communityApi.themes()]);
      setGroups(g);
      setThemes(t);
      setGroupsError(null);
    } catch (e) {
      if (isSessionLost(e)) return;
      setGroupsError(message(e));
    }
  }, [meUct, setThemes]);

  // Lecture au montage et à chaque mois : l'état n'est posé qu'à l'arrivée de la réponse.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reloadClub();
  }, [reloadClub]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reloadGroups();
  }, [reloadGroups]);

  // Sorties où le membre est inscrit → son flux d'abonnement (une fois par liste différente).
  const sent = useRef('');
  useEffect(() => {
    const range = vpdive.loadedRange;
    if (!meUct || !range) return;
    const items = outingItems(vpdive.events);
    const key = `${meUct}|${range.join('/')}|${JSON.stringify(items)}`;
    if (key === sent.current) return;
    sent.current = key;
    communityApi.myOutings(range[0], range[1], items).catch((e) => {
      // Renvoyé à la prochaine lecture plutôt que jamais.
      if (sent.current === key) sent.current = '';
      console.warn('Flux d’abonnement non mis à jour :', e);
    });
  }, [vpdive.events, vpdive.loadedRange, meUct]);

  const events = useMemo(() => {
    // « Voir en tant que » un membre : les propositions des autres, en attente, ne s'affichent pas.
    const shown = clubEvents.filter((e) => admin || e.status === 'approved' || e.by.uct === meUct);
    const own = [...shown.map((e) => clubToCalendar(e, meUct, groups ?? [])), ...external.map(externalToCalendar)];
    return [...vpdive.events, ...own].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }, [vpdive.events, clubEvents, external, meUct, groups, admin]);

  const pending = useMemo(() => (admin ? clubEvents.filter((e) => e.status === 'pending') : []), [admin, clubEvents]);

  return { events, clubEvents, external, failed, clubError, groups, groupsError, themes, pending, reloadClub, reloadGroups, setGroups, setThemes };
}
