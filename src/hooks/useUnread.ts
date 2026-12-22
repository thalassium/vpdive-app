import { useCallback, useEffect, useState } from 'react';
import { vpdive, isSessionLost } from '../services/vpdive';
import { messaging } from '../services/messaging';
import { badgeUnread } from '../lib/groupInbox';
import { onMessageInGroup } from '../lib/push';
import { groupInbox, useGroupInbox } from './useGroupInbox';

/**
 * Pastille de la messagerie : conversations VPDive non lues, plus les non-lus des
 * groupes Gabian (hors sourdine) que tient la boîte des groupes. Toutes les minutes,
 * et pas quand l'onglet est caché (pare-feu VPDive) : relue dès le retour au premier
 * plan. C'est ce rythme qui relit aussi les groupes, pour toute l'appli.
 */
export function useUnread() {
  const [vpdiveUnread, setVpdiveUnread] = useState(0);
  const { groups } = useGroupInbox();

  const refreshUnread = useCallback(() => {
    if (!vpdive.getSession()) return;
    // Session perdue pendant la relecture : retour à la connexion, pas une pastille à zéro en silence.
    messaging.unread().then(setVpdiveUnread, (e) => {
      if (!isSessionLost(e)) setVpdiveUnread(0);
    });
  }, []);

  useEffect(() => {
    const tick = (force: boolean) => {
      if (document.hidden || !vpdive.getSession()) return;
      refreshUnread();
      void groupInbox.refresh({ force });
    };
    tick(false);
    const id = window.setInterval(() => tick(false), 60_000);
    const onVisible = () => tick(true);
    document.addEventListener('visibilitychange', onVisible);
    // Les pastilles montent dès le message, sans attendre la minute.
    const stopListening = onMessageInGroup(() => void groupInbox.refresh({ force: true }));
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      stopListening();
    };
  }, [refreshUnread]);

  return { unread: vpdiveUnread + badgeUnread(groups), refreshUnread };
}
