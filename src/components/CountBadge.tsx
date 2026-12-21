const TONES = {
  /** Rose du club, chiffre marine : non-lus, « Mes événements ». */
  fill: 'bg-fill text-on-fill',
  /** Verre clair : compteur d'un bouton discret. */
  soft: 'bg-tint text-brand',
  /** Blanc plein, chiffre marine : compteur posé sur une pilule choisie (bouton ou onglet). */
  surface: 'bg-ink text-on-fill',
  /** Bordé : compteur d'un onglet. */
  outline: 'bg-surface border border-line text-ink',
  /** Bordé d'alerte : ce qui est à traiter en premier. */
  warn: 'bg-surface border border-warn text-warn',
} as const;

const SIZES = { sm: 'min-w-5 h-5 px-1 text-xs', md: 'min-w-6 h-6 px-1.5 text-sm' } as const;

/**
 * Pastille ronde d'un compteur (non-lus, inscriptions, éléments à traiter).
 * `label` : ce qu'elle compte, pour les lecteurs d'écran (sinon le nombre est lu tel quel, dans
 * le texte du bouton qui la porte). `max` : au-delà, « 9+ ».
 */
export function CountBadge({
  count,
  tone = 'soft',
  size = 'md',
  label,
  max,
  className = '',
}: {
  count: number;
  tone?: keyof typeof TONES;
  size?: keyof typeof SIZES;
  label?: string;
  max?: number;
  className?: string;
}) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      className={`${SIZES[size]} ${TONES[tone]} rounded-full font-bold tabular-nums inline-flex items-center justify-center shrink-0 ${className}`}
    >
      {max !== undefined && count > max ? `${max}+` : count}
    </span>
  );
}
