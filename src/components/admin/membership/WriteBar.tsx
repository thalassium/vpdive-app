import { AlertTriangle, Check, ScrollText, X } from 'lucide-react';
import { SectionTitle } from '../../SectionTitle';
import { Spinner } from '../../Spinner';
import type { Fix } from '../../../lib/membership';
import { jobsFor, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { MemberSheetButton } from '../../member/MemberLink';
import type { ReactNode } from 'react';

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

/**
 * La barre du bas : écrire les corrections cochées (une fiche après l'autre,
 * arrêt au premier problème), relire les fiches, le journal.
 */
export function WriteBar({ data, selected, onPickAll, refreshButton, onLog }: { data: MembershipData; selected: { r: Row; f: Fix }[]; onPickAll?: () => void; refreshButton: ReactNode; onLog: () => void }) {
  const { progress, writing, confirming, setConfirming, writeJobs, stopAfterCurrent, targets } = data;
  const jobs = jobsFor(selected, targets);
  const apply = () => writeJobs(jobs);
  return (
      <div className="sticky -bottom-4 z-10 -mx-3 sm:-mx-5 px-3 sm:px-5 py-3 bg-sheet border-t border-line flex flex-wrap items-center gap-3">
        {writing ? (
          <>
            <Spinner className="text-brand" />
            <span className="text-sm text-ink tabular-nums">
              Écriture {writing.done + 1}/{writing.total} : {writing.name}…
            </span>
            <button type="button" onClick={stopAfterCurrent} className="btn btn-quiet sm:h-9 text-sm">
              Arrêter après cette fiche
            </button>
          </>
        ) : confirming ? (
          <>
            <span className="text-sm text-ink">
              Écrire {selected.length} correction{selected.length > 1 ? 's' : ''} sur {jobs.length} fiche{jobs.length > 1 ? 's' : ''} VPDive{'\u00a0'}?
            </span>
            <button type="button" onClick={() => void apply()} className="btn btn-primary">
              Écrire dans VPDive
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn btn-quiet sm:h-9 text-sm">
              Annuler
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={!selected.length || !!progress} onClick={() => setConfirming(true)} className="btn btn-primary">
              Écrire dans VPDive ({selected.length})
            </button>
            {onPickAll && (
              <button type="button" onClick={onPickAll} className="btn btn-quiet sm:h-9 text-sm">
                Tout cocher
              </button>
            )}
            {refreshButton}
            <button type="button" onClick={onLog} className="btn btn-quiet sm:h-9 text-sm" title="Les fiches écrites par les corrections rapides, avec la fiche d’avant">
              <ScrollText className="w-4 h-4" /> Journal
            </button>
            <span className="text-sm text-muted">
              {progress
                ? 'Lecture des fiches VPDive en cours : le bouton s’active quand elle est finie.'
                : !selected.length
                  ? 'Cochez les corrections à écrire.'
                  : 'Chaque fiche est relue après l’écriture, et le lot s’arrête au premier problème. La fiche d’avant est gardée dans le journal.'}
            </span>
          </>
        )}
      </div>
  );
}
