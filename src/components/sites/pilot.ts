// Sans three.js : partagé entre l'écran (commandes, mini-carte) et la scène 3D.

/** Les commandes du ROV, chacune entre -1 et 1. */
export interface PilotInput {
  /** Avancer (1) ou reculer (-1). */
  fwd: number;
  /** Pivoter à droite (1) ou à gauche (-1). */
  turn: number;
  /** Monter (1) ou descendre (-1). */
  lift: number;
  /** Un pas vertical en mètres demandé par un clic sur la glissière, consommé par la scène. */
  step: number;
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

export const idlePilot = (): PilotInput => ({ fwd: 0, turn: 0, lift: 0, step: 0 });

// Clavier (ordinateur), par position de touche : ZQSD (WASD en QWERTY) et flèches.
export const PILOT_KEYS: Partial<Record<string, ['fwd' | 'turn' | 'lift', number]>> = {
  ArrowUp: ['lift', 1],
  PageUp: ['lift', 1],
  ArrowDown: ['lift', -1],
  PageDown: ['lift', -1],
  KeyW: ['fwd', 1],
  KeyS: ['fwd', -1],
  KeyA: ['turn', -1],
  ArrowLeft: ['turn', -1],
  KeyD: ['turn', 1],
  ArrowRight: ['turn', 1],
};

/** Le pas d'un clic sur la glissière : 2 m vers le haut dans sa moitié haute, vers le bas dans l'autre. */
export const liftStep = (y: number, top: number, height: number) => (y < top + height / 2 ? 2 : -2);
