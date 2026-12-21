/**
 * Fond de l'application, derrière tout le contenu : l'eau profonde, du bleu de
 * surface au marine du club, traversée de trois faisceaux de lumière très
 * atténués (blanc 6 % → 2 %, bords flous). Immobile : aucune bulle, aucune
 * animation. Fixe (-z-10), décoratif (aria-hidden), absent de l'impression.
 */
export function SeaBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-canvas bg-[linear-gradient(to_bottom,var(--water-top),var(--water-mid)_45%,var(--water-deep))] print:hidden"
    >
      {BEAMS.map((b, i) => (
        <span
          key={i}
          className="absolute -top-[20vh] h-[140vh] origin-top bg-[linear-gradient(to_bottom,rgb(255_255_255/0.06),rgb(255_255_255/0.02)_70%,transparent)] blur-[6px]"
          style={{ left: b.left, width: b.width, transform: `rotate(${b.angle}deg)` }}
        />
      ))}
    </div>
  );
}

// Positions fixes : même rendu à chaque visite.
const BEAMS = [
  { left: '18%', width: '9vw', angle: 16 },
  { left: '46%', width: '14vw', angle: 14 },
  { left: '74%', width: '7vw', angle: 18 },
];
