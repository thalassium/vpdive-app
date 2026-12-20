import { useCallback, useEffect, useRef, useState } from 'react';
import { vpdive, isSessionLost } from '../services/vpdive';
import { messaging } from '../services/messaging';
import { communityApi } from '../services/communityApi';
import { groupsUnread } from '../lib/inbox';

/**
 * Pastille de la messagerie : conversations VPDive non lues et messages non lus
 * des groupes Gabian (serveur de l'appli), relus
 * toutes les minutes, et pas quand l'onglet est caché (pare-feu VPDive) : relue
 * dès le retour au premier plan.
 */
const GROUPS_FRESH_MS = 55_000;

export function useUnread() {
  const [unread, setUnread] = useState(0);

  // Non-lus des groupes, gardés une minute : la Messagerie ouverte les donne déjà, pas de seconde relecture.
  const groupsRef = useRef<{ n: number; at: number } | null>(null);

  const refreshUnread = useCallback((known?: number) => {
    if (!vpdive.getSession()) return;
    if (known !== undefined) groupsRef.current = { n: known, at: Date.now() };
    const cached = groupsRef.current;
    // Un groupe illisible (serveur de l'appli injoignable) n'efface pas les non-lus VPDive.
    const groups =
      cached && Date.now() - cached.at < GROUPS_FRESH_MS
        ? Promise.resolve(cached.n)
        : communityApi.myGroups().then((list) => {
            const n = groupsUnread(list);
            groupsRef.current = { n, at: Date.now() };
            return n;
          }, () => 0);
    // Session perdue pendant la relecture : retour à la connexion, pas une pastille à zéro en silence.
    messaging.unread().then(
      async (n) => setUnread(n + (await groups)),
      (e) => {
        if (!isSessionLost(e)) setUnread(0);
      },
    );
  }, []);

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) refreshUnread();
    };
    tick();
    const id = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refreshUnread]);

  return { unread, refreshUnread };
}
