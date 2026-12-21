import { disablePush } from '../lib/push';
import { groupInbox } from './useGroupInbox';
import { useCallback, useEffect, useRef, useState } from 'react';
import { vpdive, type Session } from '../services/vpdive';
import { PERSIST_PREFIX, sessionWatch } from '../services/vpdive/transport';
import { appApi } from '../services/appApi';

/** Caches de session de l'appli (documents, adhésions, libellés, météo, sorties DP, lectures VPDive) : effacés à la déconnexion, le téléphone peut être partagé. */
const SESSION_CACHE_PREFIXES = ['docs-status:', 'member-record:', 'club-member-v2:', 'my-labels:', 'meteo:', 'dp-events:', PERSIST_PREFIX];
function clearSessionCaches() {
  // Les groupes du membre (gardés en mémoire) : un autre membre qui se reconnecte ne voit rien des siens.
  groupInbox.reset();
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && SESSION_CACHE_PREFIXES.some((p) => k.startsWith(p))) keys.push(k);
    }
    keys.forEach((k) => sessionStorage.removeItem(k));
    // Listes d'inscrits gardées pour les statistiques et brouillons de sortie (sur l'appareil, d'une session à l'autre).
    const kept: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('stats-roster:') || k?.startsWith('outing-draft:')) kept.push(k);
    }
    kept.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Stockage interdit (navigation privée) : rien à effacer.
  }
}

/**
 * La session VPDive de l'appli : connexion, perte en cours d'usage (fenêtre de
 * reconnexion, l'écran reste monté dessous), reconnexion et déconnexion.
 */
export function useSessionState() {
  const [session, setSession] = useState<Session | null>(() => vpdive.getSession());
  /**
   * Session VPDive perdue en cours d'usage (expirée, révoquée) : le message de la fenêtre
   * de reconnexion. L'écran reste monté dessous, rien de ce qui était saisi n'est perdu.
   */
  const [lost, setLost] = useState<string | null>(null);

  // Les clients réseau signalent la perte (SessionWatch) : la reconnexion s'ouvre, une fois.
  // Seulement connecté : un appel qui échoue après « Se déconnecter » n'ouvre rien.
  const signedIn = session !== null;
  const loggingOut = useRef(false);
  useEffect(() => {
    if (!signedIn) return;
    loggingOut.current = false;
    return sessionWatch.watch((e) => {
      // Déconnexion en cours : une relecture qui échoue juste après ne rouvre pas la reconnexion.
      if (!loggingOut.current) setLost(e.message);
    });
  }, [signedIn]);

  const logout = useCallback(async () => {
    loggingOut.current = true;
    // D'abord le serveur de l'appli (il lui faut encore la session VPDive), puis VPDive, puis le local.
    // Cet appareil cesse de recevoir les notifications du membre qui s'en va.
    await disablePush();
    await appApi.logout();
    vpdive.logout();
    clearSessionCaches();
    setLost(null);
    setSession(null);
  }, []);

  /** Reconnecté : même membre, l'écran continue avec la nouvelle session ; autre membre, tout repart de zéro. */
  const reconnected = (s: Session) => {
    if (session && session.userId !== s.userId) clearSessionCaches();
    // Même si VPDive rend le même jeton (perte signalée par le serveur de l'appli).
    sessionWatch.restored();
    setLost(null);
    setSession(s);
  };

  return { session, setSession, lost, logout, reconnected };
}
