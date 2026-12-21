import { useState } from 'react';
import { AlertTriangle, RefreshCw, Search } from 'lucide-react';
import { BrevetMapView } from './BrevetMapView';
import { appApi } from '../../services/appApi';
import { normalizeName } from '../../lib/fuzzy';
import { Journal } from './membership/Journal';
import { Reconciliation } from './membership/Reconciliation';
import { useMembershipData } from './membership/useMembershipData';
import type { Row } from './membership/shared';

/**
 * Gestion des adhésions, rapprochement : chaque personne de la saison vue par
 * HelloAsso (ce qui est payé), la FFESSM (exports Mon Club déposés ici) et
 * VPDive (la fiche), sur un seul écran (membership/Reconciliation). Données et
 * lectures : membership/useMembershipData, lues une fois et gardées tant que la
 * fenêtre est ouverte. Les fiches VPDive sont lues une à une (la file du
 * transport les espace) et gardées 6 h ; « Relire les fiches » après des corrections.
 */
export function MembershipTab({
  onCounts,
  onWriting,
  forgetRef,
}: {
  /** Personnes à relier ou à corriger. */
  onCounts?: (open: number) => void;
  /** Écriture dans VPDive en cours ou finie : le panneau ne se ferme pas pendant. */
  onWriting?: (busy: boolean) => void;
  /** Rempli ici : à appeler après une validation (onglet À traiter), la fiche de ce membre est relue. */
  forgetRef?: { current: ((uct: string) => void) | null };
}) {
  const data = useMembershipData({ onCounts, onWriting, forgetRef });
  const { brevetsImport, brevetMap, setBrevetMap, catalog, progress, readError, loading, haError, loadError, loadHelloasso, refresh, stopReading, resumeReading, busy } = data;
  const [configOpen, setConfigOpen] = useState(false);
  const [query, setQuery] = useState('');
  /** Journal des écritures ouvert. */
  const [logOpen, setLogOpen] = useState(false);
  const q = normalizeName(query);
  const matches = (r: Row) => !q || normalizeName(`${r.p.name} ${r.match.member?.name ?? ''} ${r.p.ffessm?.licence ?? ''}`).includes(q);

  if (logOpen) return <Journal catalog={catalog} onClose={() => setLogOpen(false)} />;

  if (configOpen) {
    return (
      <BrevetMapView
        brevets={[...new Set((brevetsImport?.rows ?? []).map((r) => r.brevet))]}
        map={brevetMap}
        onSave={async (brevet, levels) => setBrevetMap(await appApi.setBrevetMap(brevet, levels))}
        onClose={() => setConfigOpen(false)}
      />
    );
  }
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

  const refreshButton = (
    <button type="button" onClick={refresh} disabled={!!progress || loading || busy} className="btn btn-quiet sm:h-9 text-sm" title="Relit les fiches VPDive, sans le cache de la session">
      <RefreshCw className="w-4 h-4" /> Relire les fiches VPDive
    </button>
  );

  const search = (
    <label className="relative flex-1 min-w-[12rem] max-w-xs ml-auto">
      <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom ou n° de licence" aria-label="Chercher" className="field w-full sm:h-9 pl-9" />
    </label>
  );

  return (
    <Reconciliation
      data={data}
      matches={matches}
      errors={errors}
      progressBar={progressBar}
      refreshButton={refreshButton}
      search={search}
      onConfig={() => setConfigOpen(true)}
      onLog={() => setLogOpen(true)}
    />
  );
}
