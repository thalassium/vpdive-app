import { useState } from 'react';
import { AlertTriangle, RefreshCw, ScrollText, Search } from 'lucide-react';
import { normalizeName } from '../../lib/fuzzy';
import { Exports } from './membership/Exports';
import { Journal } from './membership/Journal';
import { Reconciliation } from './membership/Reconciliation';
import { useMembershipData } from './membership/useMembershipData';
import type { Row } from './membership/shared';

/**
 * Gestion des adhésions : le rapprochement (HelloAsso, exports FFESSM et fiches
 * VPDive de chaque personne de la saison) et l'onglet des exports FFESSM, sur
 * les mêmes données (membership/useMembershipData), lues une fois et gardées
 * tant que l'écran est ouvert. Les fiches VPDive sont lues une à une (la file du
 * transport les espace) et gardées 6 h.
 */
export function MembershipTab({ view, ...options }: { view: 'reconcile' | 'exports' } & Parameters<typeof useMembershipData>[0]) {
  const data = useMembershipData(options);
  const { catalog, progress, readError, loading, haError, loadError, loadHelloasso, refresh, stopReading, resumeReading, busy } = data;
  const [query, setQuery] = useState('');
  /** Journal des écritures ouvert. */
  const [logOpen, setLogOpen] = useState(false);
  const q = normalizeName(query);
  const matches = (r: Row) => !q || normalizeName(`${r.p.name} ${r.match.member?.name ?? ''} ${r.p.ffessm?.licence ?? ''}`).includes(q);

  const progressBar = (progress || readError) && (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted" aria-live="polite">
      {progress ? (
        <>
          <span className="tabular-nums">
            Lecture des fiches VPDive… {progress.done}/{progress.total}
          </span>
          <span aria-hidden className="h-1 w-32 rounded-full bg-line overflow-hidden">
            <span className="block h-full bg-fill transition-[width]" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </span>
          <button
            type="button"
            onClick={stopReading}
            className="btn btn-quiet sm:h-8 text-sm"
          >
            Arrêter
          </button>
        </>
      ) : (
        <>
          <span className="text-danger">{readError}</span>
          <button type="button" onClick={resumeReading} className="btn btn-quiet sm:h-8 text-sm">
            <RefreshCw className="w-4 h-4" /> Reprendre
          </button>
        </>
      )}
    </div>
  );

  const errors = (loadError || haError) && (
    <div role="alert" className="p-3 rounded-2xl bg-danger-soft text-danger text-sm flex flex-wrap items-center gap-3">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span className="flex-1 min-w-0">{haError ? `HelloAsso : ${haError}` : loadError}</span>
      {haError && (
        <button type="button" onClick={loadHelloasso} className="btn btn-quiet sm:h-8 text-sm">
          <RefreshCw className="w-4 h-4" /> Réessayer
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {errors}
      {view === 'exports' ? (
        <Exports data={data} />
      ) : logOpen ? (
        <Journal catalog={catalog} onClose={() => setLogOpen(false)} />
      ) : (
        <>
          {progressBar}
          <Reconciliation
            data={data}
            matches={matches}
            tools={
              <div className="flex-1 flex flex-wrap items-center justify-end gap-2">
                <label className="relative flex-1 min-w-48 max-w-xs">
                  <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom ou n° de licence" aria-label="Chercher" className="field w-full sm:h-9 pl-9" />
                </label>
                <button type="button" onClick={refresh} disabled={!!progress || loading || busy} className="btn btn-quiet sm:h-9 text-sm" title="Relit les fiches VPDive, sans le cache de la session">
                  <RefreshCw className="w-4 h-4" /> Relire les fiches VPDive
                </button>
                <button type="button" onClick={() => setLogOpen(true)} className="btn btn-quiet sm:h-9 text-sm">
                  <ScrollText className="w-4 h-4" /> Journal
                </button>
              </div>
            }
          />
        </>
      )}
    </div>
  );
}
