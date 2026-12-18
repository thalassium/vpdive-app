import { Vector3 } from 'three';

/** Le ROV monte jusqu'à 3 m au-dessus de l'eau, pour voir le récif depuis la surface. */
export const ROV_CEILING = 3;

/** L'état du ROV, gardé par la scène : il survit au passage par la carte. */
export interface RovState {
  pos: Vector3;
  /** Cap en radians, sens horaire depuis le nord du quadrillage (-Z). */
  heading: number;
  speed: number;
  yawRate: number;
  vy: number;
  /** Pilote automatique (Recentrer, suivi, toucher sur le fond) : interrompu dès qu'on touche aux commandes. */
  goal: { pos: Vector3; heading: number } | null;
  /** Faux tant que le ROV n'a pas été posé à son départ. */
  placed: boolean;
}

export const newRovState = (): RovState => ({ pos: new Vector3(), heading: 0, speed: 0, yawRate: 0, vy: 0, goal: null, placed: false });
