// Sans three.js : partagé entre l'écran (commandes, mini-carte) et la scène 3D.

/** Les commandes du ROV, chacune entre -1 et 1. */
export interface PilotInput {
  /** Avancer (1) ou reculer (-1). */
  fwd: number;
  /** Pivoter à droite (1) ou à gauche (-1). */
  turn: number;
  /** Monter (1) ou descendre (-1). */
  lift: number;
}

/** Où est le ROV, écrit par la scène à chaque image et lu par la mini-carte. */
export interface Telemetry {
  /** Position en mètres dans le repère du site (x vers l'est, y vers le nord du quadrillage). */
  x: number;
  y: number;
  /** Cap du ROV en degrés (0 = nord du quadrillage). */
  heading: number;
  depth: number;
}

export const idlePilot = (): PilotInput => ({ fwd: 0, turn: 0, lift: 0 });
