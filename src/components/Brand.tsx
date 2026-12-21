/**
 * Logo officiel Septentrion Environnement (public/logo.png), en blanc : l'appli est
 * sous l'eau partout. Le fichier est une encre marine sur transparence ; un filtre le
 * passe en blanc plutôt qu'un second fichier.
 */
export function Logo({ className = 'h-10' }: { className?: string }) {
  return (
    <img
      src="/logo.png"
      alt="Septentrion Environnement"
      width={520}
      height={387}
      className={`${className} w-auto select-none brightness-0 invert`}
      draggable={false}
    />
  );
}
