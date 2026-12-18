/** Gorgone (corail en éventail de Méditerranée), au trait comme les icônes lucide. */
export function Gorgon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {/* pied */}
      <path d="M9 22h6" />
      <path d="M12 22v-7" />
      {/* trois branches maîtresses */}
      <path d="M12 15V3" />
      <path d="M12 15c-3-1.5-5-5-5.5-10" />
      <path d="M12 15c3-1.5 5-5 5.5-10" />
      {/* rameaux */}
      <path d="M8.3 11.2 4 8.5" />
      <path d="M15.7 11.2 20 8.5" />
      <path d="m12 8.5-2.2-3" />
      <path d="m12 8.5 2.2-3" />
    </svg>
  );
}
