/**
 * Les thèmes des projets du club. Les identifiants sont ceux du serveur
 * (server/community.ts, THEME_IDS) ; couleurs, icônes et noms par défaut vivent
 * ici, un super-admin peut changer les noms.
 * Couleurs foncées : texte blanc lisible dessus (≥ 4,5:1).
 */
import { Compass, Megaphone, Microscope, PartyPopper, Truck, type LucideIcon } from 'lucide-react';

export type ThemeId = 'sciences' | 'explo' | 'vie' | 'logistique' | 'com';

export interface Theme {
  id: ThemeId;
  name: string;
  color: string;
  icon: LucideIcon;
}

export const THEMES: Theme[] = [
  { id: 'sciences', name: 'Sciences Participatives', color: '#0f7a5c', icon: Microscope },
  { id: 'explo', name: 'Plongée Explo', color: '#1d4f91', icon: Compass },
  { id: 'vie', name: 'Vie du club', color: '#b23a5b', icon: PartyPopper },
  { id: 'logistique', name: 'Logistique', color: '#8a5a12', icon: Truck },
  { id: 'com', name: 'Communication', color: '#6b3fa0', icon: Megaphone },
];

/** Fond clair teinté : la couleur du thème y reste lisible en texte, sur l'eau comme à l'impression. */
export const themeTint = (color: string): string => `color-mix(in srgb, ${color} 15%, white)`;

const UNSORTED: Theme = { id: 'vie', name: 'Sans thème', color: '#5b6b7f', icon: PartyPopper };

/** Noms choisis par un super-admin (relus avec les thèmes, hooks/useClubAgenda.ts). */
let names: Partial<Record<ThemeId, string>> = {};
export function setThemeNames(list: { id: ThemeId; name: string | null }[]): void {
  names = Object.fromEntries(list.filter((t) => t.name).map((t) => [t.id, t.name]));
}

export const themeOf = (id: string | null | undefined): Theme => {
  const t = THEMES.find((x) => x.id === id);
  return t ? { ...t, name: names[t.id] ?? t.name } : UNSORTED;
};

/** Les thèmes dans leur ordre, avec les noms choisis. */
export const allThemes = (): Theme[] => THEMES.map((t) => themeOf(t.id));
