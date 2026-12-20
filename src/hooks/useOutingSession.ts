import { useEffect, useState, useSyncExternalStore } from 'react';
import { vpdive, type CalendarEvent, type Session } from '../services/vpdive';
import { appApi } from '../services/appApi';
import { isRecord, sessionCache } from '../lib/cache';
import { createOutingSession, type Draft, type OutingSession, type OutingState } from '../lib/outingSession';

/** Brouillons sur l'appareil (localStorage), sans limite de durée ; une forme inattendue est ignorée. */
const drafts = sessionCache(
  'outing-draft:v1:',
  Infinity,
  (v): v is Draft => isRecord(v) && isRecord(v.doc) && Array.isArray(v.doc.dives) && typeof v.baseRev === 'number' && typeof v.by === 'string',
  { field: '', storage: () => localStorage },
);

/** Cet onglet, pour le bail d'édition : le même après un rechargement de la page (sessionStorage). */
function editorClient(): string {
  const fresh = () => `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  try {
    const id = sessionStorage.getItem('outing-client') ?? fresh();
    sessionStorage.setItem('outing-client', id);
    return id;
  } catch {
    return fresh();
  }
}

const browserClock = {
  now: () => new Date(),
  setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clearTimeout: (h: unknown) => window.clearTimeout(h as number | undefined),
};

function openSession(event: CalendarEvent, session: Session, client: string, sessionLost: (e: unknown) => boolean): OutingSession {
  const token = event.token;
  return createOutingSession({
    event,
    clubName: session.clubName,
    me: `${session.firstName} ${session.lastName}`.trim() || session.email,
    store: {
      load: () => Promise.all([vpdive.fetchRoster(token), appApi.getOuting(token, client)]).then(([roster, res]) => ({ roster, ...res })),
      read: () => appApi.getOuting(token, client),
      save: (doc, baseRev) => appApi.saveOuting(token, doc, baseRev, client),
      lease: (op, opts) => appApi.outingLock(token, op, client, opts),
    },
    drafts: { read: () => drafts.read(token), write: (d) => drafts.write(token, d), forget: () => drafts.forget(token) },
    clock: browserClock,
    visible: () => document.visibilityState === 'visible',
    sessionLost,
  });
}

/**
 * La session d'édition de la sortie choisie (une par sortie) : ouverte au choix,
 * quittée (ce qui reste part, la main est rendue) quand on en change ou ferme.
 */
export function useOutingSession(event: CalendarEvent | null, session: Session, onSessionLost: (e: unknown) => boolean): OutingSession | null {
  const [client] = useState(editorClient);
  const [current, setCurrent] = useState<{ token: string | null; outing: OutingSession | null }>({ token: null, outing: null });
  const token = event?.token ?? null;
  let outing = current.outing;
  if (current.token !== token) {
    outing = event && openSession(event, session, client, onSessionLost);
    setCurrent({ token, outing });
  }

  useEffect(() => {
    if (!outing) return;
    outing.start();
    void outing.load();
    const onHide = () => outing.pageHide();
    const onVisibility = () => outing.visibilityChanged();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      outing.dispose();
    };
  }, [outing]);

  // Fermer l'onglet avec des modifications en attente : le navigateur demande confirmation.
  const pending = useSyncExternalStore(outing?.subscribe ?? noSubscribe, () => (outing ? outing.getState().saveState !== 'saved' : false));
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  return outing;
}

const noSubscribe = () => () => undefined;

/** L'état de la session, relu à chaque changement. */
export function useOutingState(outing: OutingSession): OutingState {
  return useSyncExternalStore(outing.subscribe, outing.getState);
}
