declare module '@mapbox/martini' {
  /** Maillage adaptatif (RTIN) d'une grille carrée de 2^n + 1 points. */
  export default class Martini {
    constructor(gridSize?: number);
    createTile(terrain: Float32Array): {
      /** Sommets (colonne, ligne) et triangles, pour une erreur verticale maximale donnée. */
      getMesh(maxError?: number): { vertices: Uint16Array; triangles: Uint32Array };
    };
  }
}
