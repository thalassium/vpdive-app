import { AlertTriangle, Check, X } from 'lucide-react';
import { SectionTitle } from '../../SectionTitle';
import { Spinner } from '../../Spinner';
import type { Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { MemberSheetButton } from '../../member/MemberLink';

/** Le compte rendu des écritures, fiche par fiche. */
export function WriteResults({ data }: { data: MembershipData }) {
  const { results, setResults, resultsRef } = data;
  return (
    <>
      {results.length > 0 && (
        <section ref={resultsRef} className="card overflow-hidden scroll-mt-4" aria-live="polite">
          <SectionTitle
            flush
            count={
              <>
                {results.filter((x) => x.ok).length} fiche{results.filter((x) => x.ok).length > 1 ? 's' : ''}
                {results.some((x) => !x.ok) && ' · arrêté au premier problème'}
              </>
            }
            actions={
              // Croix en blanc : le gris des icônes se perdrait sur le marine.
              <button type="button" onClick={() => setResults([])} className="icon-btn ml-auto -my-1 text-on-accent hover:text-on-accent hover:bg-surface/60" aria-label="Fermer le compte rendu">
                <X className="w-4 h-4" />
              </button>
            }
          >
            Écrit dans VPDive
          </SectionTitle>
          <ul className="zebra divide-y divide-line">
            {results.map((x) => (
              <li key={x.uct} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                {x.ok ? <Check className="w-4 h-4 mt-0.5 text-ok shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 text-danger shrink-0" />}
                <span className="flex-1 sm:flex-none sm:w-52 min-w-0 font-medium text-ink truncate">{x.name}</span>
                <span className={`flex-1 min-w-0 ${x.ok ? 'text-muted' : 'text-danger'}`}>
                  {x.message}
                  {x.warning && <span className="block text-warn">{x.warning}</span>}
                </span>
                {/* La fiche relue dans l'appli (le lien vers VPDive y est). */}
                <MemberSheetButton member={{ uct: x.uct, name: x.name }} className="-my-1.5" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** La barre du bas : écrire les corrections des personnes cochées (sans coche, de toutes), puis l'avancement de l'écriture. */
export function WriteBar({ data, rows, onWrite }: { data: MembershipData; /** Personnes que l'appli peut corriger. */ rows: Row[]; onWrite: (rows: Row[]) => void }) {
  const { progress, writing, picked, stopAfterCurrent } = data;
  const checked = rows.filter((r) => picked.has(r.p.key));
  const list = checked.length ? checked : rows;
  return (
    <div className="sticky bottom-4 z-10 rounded-2xl px-4 py-3 bg-bar text-on-bar border border-line shadow-lift flex flex-wrap items-center gap-3" aria-live="polite">
      {writing ? (
        <>
          <Spinner className="text-brand" />
          <span className="text-sm tabular-nums">
            Écriture {writing.done + 1}/{writing.total} : {writing.name}…
          </span>
          <button type="button" onClick={stopAfterCurrent} className="btn btn-quiet sm:h-9 text-sm">
            Arrêter après cette fiche
          </button>
        </>
      ) : (
        <button type="button" disabled={!!progress || !list.length} onClick={() => onWrite(list)} className="btn btn-primary">
          {list.length ? `Mettre à jour ${list.length} fiche${list.length > 1 ? 's' : ''} VPDive` : 'Rien à écrire dans VPDive'}
        </button>
      )}
    </div>
  );
}
