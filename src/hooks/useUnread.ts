import { useCallback, useEffect, useState } from 'react';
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
export function useUnread() {
  const [unread, setUnread] = useState(0);

  const refreshUnread = useCallback(() => {
    if (!vpdive.getSession()) return;
    // Un groupe illisible (serveur de l'appli injoignable) n'efface pas les non-lus VPDive.
    const groups = communityApi.myGroups().then(groupsUnread, () => 0);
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
