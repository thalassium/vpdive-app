/**
 * Les thèmes des projets du club. Les identifiants sont ceux du serveur
 * (server/community.ts, THEME_IDS) ; noms, couleurs et icônes vivent ici.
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

const UNSORTED: Theme = { id: 'vie', name: 'Sans thème', color: '#5b6b7f', icon: PartyPopper };

export const themeOf = (id: string | null | undefined): Theme => THEMES.find((t) => t.id === id) ?? UNSORTED;
