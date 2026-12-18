import { useEffect, useState } from 'react';

/**
 * Les écrans ; l'écran affiché est dans l'adresse (#cours…), et chaque changement
 * d'écran pose une entrée d'historique : le bouton Retour du téléphone revient à
 * l'écran précédent au lieu de quitter l'appli.
 *
 * Quatre onglets (NAV) : Agenda, Plongée, Messagerie, Profil. L'onglet Plongée en
 * regroupe trois : Cours, Sites, Gestion de sortie (DIVE_SCREENS).
 */
export const DIVE_SCREENS = ['cours', 'sites', 'gestion'] as const;
export type DiveScreen = (typeof DIVE_SCREENS)[number];
export type Tab = 'agenda' | DiveScreen | 'messages' | 'profil';
const SCREENS: readonly Tab[] = ['agenda', ...DIVE_SCREENS, 'messages', 'profil'];

export type NavId = 'agenda' | 'plongee' | 'messages' | 'profil';
export const NAV: { id: NavId; label: string }[] = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'plongee', label: 'Plongée' },
  { id: 'messages', label: 'Messagerie' },
  { id: 'profil', label: 'Profil' },
];
export const isDiveScreen = (t: Tab): t is DiveScreen => (DIVE_SCREENS as readonly Tab[]).includes(t);
/** L'onglet qui porte un écran. */
export const navOf = (t: Tab): NavId => (isDiveScreen(t) ? 'plongee' : t);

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
/** Le dernier écran de l'onglet Plongée ouvert, pour y revenir. */
const lastDive: { screen: DiveScreen } = { screen: 'cours' };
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

/** L'onglet affiché, qui suit l'adresse (Retour, Suivant, lien #onglet), et `goTo` pour en changer. */
export function useTab() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  useEffect(() => {
    if (isDiveScreen(tab)) lastDive.screen = tab;
  }, [tab]);

  // Retour / Suivant du téléphone ou du navigateur, lien #onglet : l'onglet suit l'adresse.
  useEffect(() => {
    seedHistory();
    const onNav = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, []);

  /** Autre onglet : une entrée d'historique de plus, que Retour défera. */
  const goTo = (t: Tab) => {
    if (t !== tab) {
      history.pushState(null, '', tabUrl(t));
      setTab(t);
    }
    window.scrollTo({ top: 0 });
  };

  /** Un onglet de la barre : Plongée rouvre le dernier de ses écrans (Cours la première fois). */
  const goNav = (id: NavId) => goTo(id === 'plongee' ? lastDive.screen : id);

  return { tab, goTo, goNav };
}
