import { useRef, useState } from 'react';
import { AlertTriangle, FileUp, X } from 'lucide-react';
import { appApi, type FfessmImport } from '../../../services/appApi';
import { isSessionLost } from '../../../services/vpdive';
import { frDate } from '../../../lib/dates';
import { message } from '../../../lib/errors';
import { decodeExport, parseFfessmBrevets, parseFfessmCsv, seasonLabel } from '../../../lib/membership';
import { BrevetMapView } from '../BrevetMapView';
import { Spinner } from '../../Spinner';
import type { MembershipData } from './useMembershipData';

/** Onglet Exports FFESSM : les deux exports de Mon Club, et les niveaux VPDive que valent leurs brevets. */
export function Exports({ data }: { data: MembershipData }) {
  const { season, ffessm, setFfessm, brevetsImport, setBrevetsImport, brevetMap, setBrevetMap } = data;
  return (
    <div className="max-w-5xl space-y-6">
      <div className="card paper p-4 space-y-3">
        <FfessmImportBox
          what="licences"
          current={ffessm}
          parse={parseFfessmCsv}
          save={appApi.saveFfessmImport}
          onImported={setFfessm}
          note={(list) => {
            const n = list.filter((r) => r.season === season).length;
            return n
              ? { text: `${n} licence${n > 1 ? 's' : ''} pour ${seasonLabel(season)}`, warn: false }
              : { text: `Aucune licence pour ${seasonLabel(season)} : export d’une autre saison ?`, warn: true };
          }}
        />
        <FfessmImportBox what="brevets" current={brevetsImport} parse={parseFfessmBrevets} save={appApi.saveFfessmBrevets} onImported={setBrevetsImport} />
      </div>
      <BrevetMapView
        brevets={[...new Set((brevetsImport?.rows ?? []).map((r) => r.brevet))]}
        map={brevetMap}
        onSave={async (brevet, levels) => setBrevetMap(await appApi.setBrevetMap(brevet, levels))}
      />
    </div>
  );
}

/** Dépôt d'un export de Mon Club (« Liste des licences » ou « Liste des brevets », CSV), lu ici puis partagé avec les autres admins. */
function FfessmImportBox<Row>({
  what,
  current,
  parse,
  save,
  onImported,
  note,
}: {
  what: 'licences' | 'brevets';
  current: FfessmImport<Row> | null | undefined;
  parse: (text: string) => { rows: Row[]; period: string };
  save: (rows: Row[], period: string) => Promise<FfessmImport<Row>>;
  onImported: (i: FfessmImport<Row>) => void;
  /** Ce que l'export apporte à la saison (« 42 licences pour 2026/2027 ») ; `warn` : rien pour elle. */
  note?: (rows: Row[]) => { text: string; warn: boolean };
}) {
  const input = useRef<HTMLInputElement>(null);
  const info = current && note ? note(current.rows) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      // Mon Club exporte en windows-1252 : lu en UTF-8, les accents seraient perdus.
      const { rows, period } = parse(decodeExport(await file.arrayBuffer()));
      if (!rows.length) throw new Error(`Rien trouvé : est-ce bien l’export « Liste des ${what} » de Mon Club (CSV) ?`);
      onImported(await save(rows, period));
    } catch (e) {
      if (!isSessionLost(e)) setError(message(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="w-24 shrink-0 font-semibold text-ink">
        {what === 'licences' ? 'Licences' : 'Brevets'} {current && <span className="tabular-nums font-normal text-muted">{current.rows.length}</span>}
      </span>
      <span className="text-muted">
        {current === undefined ? 'Lecture…' : current ? `${current.period ? `${current.period}, déposé` : 'Déposé'} par ${current.by} le ${frDate(current.at)}` : 'Aucun export déposé'}
        {info && !info.warn && ` (${info.text})`}
      </span>
      {info?.warn && (
        <span role="alert" className="text-warn font-medium inline-flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4" /> {info.text}
        </span>
      )}
      <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-busy={busy} className="btn btn-quiet sm:h-9 text-sm ml-auto">
        {busy ? <Spinner /> : <FileUp className="w-4 h-4" />} {current ? 'Nouvel export' : `Déposer les ${what}`}
      </button>
      {error && (
        <span role="alert" className="basis-full text-danger inline-flex items-center gap-1.5">
          <X className="w-4 h-4" /> {error}
        </span>
      )}
    </div>
  );
}
