import { createContext } from 'react';

/** Place du titre dans l'en-tête de l'appli, sur téléphone : à droite du logo. */
export const PageTitleSlot = createContext<HTMLElement | null>(null);
