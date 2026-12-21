import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Les écrans ; l'écran affiché est dans l'adresse (#cours…), et chaque changement
 * d'écran pose une entrée d'historique : le bouton Retour du téléphone revient à
 * l'écran précédent au lieu de quitter l'appli.
 *
 * Cinq onglets (NAV) : Agenda, Environnement, Engagement, Messagerie, Profil. Cours et Sites
 * de plongée s'ouvrent depuis le menu Plongée (DIVE_SCREENS), Identification depuis Environnement,
 * Gestion des adhésions (#adhesions) depuis le menu Admin, sur ordinateur.
 */
const DIVE_SCREENS = ['cours', 'sites'] as const;
export type DiveScreen = (typeof DIVE_SCREENS)[number];
export type NavId = 'agenda' | 'environnement' | 'engagement' | 'messages' | 'profil';
export type Tab = NavId | DiveScreen | 'identification' | 'adhesions';
export const NAV: { id: NavId; label: string }[] = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'environnement', label: 'Environnement' },
  { id: 'engagement', label: 'Engagement' },
  { id: 'messages', label: 'Messagerie' },
  { id: 'profil', label: 'Profil' },
];
const SCREENS: readonly Tab[] = [...NAV.map((t) => t.id), ...DIVE_SCREENS, 'identification', 'adhesions'];
/** L'onglet allumé pour cet écran : Environnement pour Identification. */
export const navOf = (t: Tab): Tab => (t === 'identification' ? 'environnement' : t);
export const isDiveScreen = (t: Tab): t is DiveScreen => (DIVE_SCREENS as readonly Tab[]).includes(t);

const tabFromHash = (): Tab => {
  const h = window.location.hash.replace('#', '');
  return SCREENS.includes(h as Tab) ? (h as Tab) : 'agenda';
};
/** Adresse d'un onglet : l'agenda sans rien (« / »), les autres en #onglet. */
const tabUrl = (t: Tab) => (t === 'agenda' ? `${location.pathname}${location.search}` : `#${t}`);

/**
 * Appli ouverte directement sur un autre onglet que l'agenda (lien, favori, raccourci
 * #messages) : l'agenda est glissé dessous dans l'historique, pour que Retour y mène
 * avant de quitter l'appli. Une fois par chargement de page, pas après un rechargement.
 */
let historySeeded = false;
function seedHistory() {
  if (historySeeded) return;
  historySeeded = true;
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type !== 'navigate' || history.state !== null) return;
  const tab = tabFromHash();
  if (tab === 'agenda') return;
  history.replaceState(null, '', tabUrl('agenda'));
  history.pushState(null, '', tabUrl(tab));
}

/** Un écran en plein travail (écriture dans VPDive) : on lui demande avant de le quitter ; une réponse false y reste. */
let leaveGuard: (() => Promise<boolean>) | null = null;
export const setLeaveGuard = (guard: (() => Promise<boolean>) | null) => {
  leaveGuard = guard;
};

/** L'onglet affiché, qui suit l'adresse (Retour, Suivant, lien #onglet), et `goTo` pour en changer. */
export function useTab() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const shown = useRef(tab);
  const show = useCallback((t: Tab) => {
    shown.current = t;
    setTab(t);
  }, []);
  /** Autre onglet : une entrée d'historique de plus, que Retour défera. */
  const move = useCallback((t: Tab) => {
    if (t !== shown.current) {
      history.pushState(null, '', tabUrl(t));
      show(t);
    }
    window.scrollTo({ top: 0 });
  }, [show]);

  // Retour / Suivant du téléphone ou du navigateur, lien #onglet : l'onglet suit l'adresse.
  useEffect(() => {
    seedHistory();
    const onNav = () => {
      const next = tabFromHash();
      if (!leaveGuard || next === shown.current) return show(next);
      // L'adresse a déjà changé : on la remet, le temps de la question.
      history.pushState(null, '', tabUrl(shown.current));
      void leaveGuard().then((ok) => ok && move(next));
    };
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, [show, move]);

  const goTo = (t: Tab) => {
    if (!leaveGuard || t === shown.current) return move(t);
    void leaveGuard().then((ok) => ok && move(t));
  };

  return { tab, goTo };
}
