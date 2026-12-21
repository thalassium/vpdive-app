import { useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ExternalLink, FileUp, Settings, X } from 'lucide-react';
import { appApi, type FfessmImport } from '../../../services/appApi';
import { GabianLoader } from '../../Gabian';
import { Spinner } from '../../Spinner';
import { frDate } from '../../../lib/dates';
import { message } from '../../../lib/errors';
import { acceptanceOf, decodeExport, parseFfessmBrevets, parseFfessmCsv, seasonLabel, type Cell, type Gap, type GapStatus, type ItemView } from '../../../lib/membership';
import { VPDIVE_MEMBER, fixKey, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { AcceptBox, FamilyPicker, VpdiveCell } from './pickers';
import { WriteBar, WriteResults } from './WriteBar';
import { MemberSheetButton } from '../../member/MemberLink';
import { isSessionLost } from '../../../services/vpdive';

const TABS: { key: GapStatus; label: string }[] = [
  { key: 'link', label: 'À relier' },
  { key: 'fix', label: 'À corriger' },
  { key: 'accepted', label: 'Acceptés' },
  { key: 'ok', label: 'À jour' },
];
const FIELDS = [
  { key: 'licence', title: 'Licence FFESSM' },
  { key: 'adhesion', title: 'Adhésion' },
  { key: 'insurance', title: 'Assurance' },
  { key: 'brevets', title: 'Brevets' },
] as const;
const MON_CLUB = 'https://monclub.ffessm.fr';

/**
 * Le rapprochement, en un écran : une ligne par personne de la saison, ce que
 * disent HelloAsso, la FFESSM et VPDive pour chaque information, et dans la
 * case de chaque écart son action (correction cochée puis écrite, cas à faire à
 * la main, ou écart accepté). Onglets : à relier, à corriger, acceptés, à jour.
 */
export function Reconciliation({ data, matches, errors, progressBar, refreshButton, search, onConfig, onLog }: {
  data: MembershipData;
  matches: (r: Row) => boolean;
  errors: ReactNode;
  progressBar: ReactNode;
  refreshButton: ReactNode;
  search: ReactNode;
  onConfig: () => void;
  onLog: () => void;
}) {
  const { season, ffessm, setFfessm, brevetsImport, setBrevetsImport, rows, loading, haError, loadError, blocked, picked, setPicked, writing } = data;
  const counts = Object.fromEntries(TABS.map((t) => [t.key, rows.filter((r) => r.status === t.key).length])) as Record<GapStatus, number>;
  const [chosen, setChosen] = useState<GapStatus | null>(null);
  // Tant que l'admin n'a pas choisi : le premier onglet où il y a à faire.
  const tab = chosen ?? (counts.link ? 'link' : counts.fix ? 'fix' : 'ok');
  const shown = rows.filter((r) => r.status === tab && matches(r));
  const open = (r: Row) => r.gaps.filter((g) => g.fix && !blocked(g.fix) && !acceptanceOf(r.p, g, season, data.checks).check && r.match.member);
  const selected = rows.flatMap((r) => open(r).filter((g) => picked.has(fixKey(r, g.fix!))).map((g) => ({ r, f: g.fix! })));
  const visibleFixes = shown.flatMap((r) => open(r).map((g) => fixKey(r, g.fix!)));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <p className="text-sm text-ink">
          Saison <strong className="font-semibold">{seasonLabel(season)}</strong>
          {/* Légende : les signes sont dits par le texte qui les suit. */}
          <span className="text-muted">
            {' '}
            · <span aria-hidden>✅</span> conforme · <span aria-hidden>❌</span> absent · <span aria-hidden>⚠️</span> différent
          </span>
        </p>
        <div className="space-y-1.5">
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
        <button type="button" onClick={onConfig} className="icon-btn ml-auto" aria-label="Réglages : correspondance des brevets" title="Correspondance des brevets">
          <Settings className="w-5 h-5" />
        </button>
      </div>
      {errors}
      <WriteResults data={data} />
      {loading ? (
        !haError && !loadError && <GabianLoader label="Lecture de HelloAsso et des membres VPDive…" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div role="radiogroup" aria-label="Personnes" className="inline-flex flex-wrap rounded-lg border border-field-border bg-surface p-1">
              {TABS.map((t) => (
                <button key={t.key} type="button" role="radio" aria-checked={tab === t.key} onClick={() => setChosen(t.key)} className="tab-pill px-3 rounded-md">
                  {t.label} <span className="tabular-nums">{counts[t.key]}</span>
                </button>
              ))}
            </div>
            {search}
          </div>
          {progressBar}
          {shown.length === 0 ? (
            <p className="py-10 text-center text-muted">{rows.length ? 'Personne dans cet onglet.' : 'Aucune adhésion ni licence pour cette saison.'}</p>
          ) : (
            // Pas d'overflow-hidden ici : la barre de titres reste collée en haut pendant le défilement.
            <div className="lg:rounded-2xl lg:border lg:border-line lg:bg-surface">
              <div className={`hidden lg:grid ${GRID} gap-4 px-4 py-2.5 bg-sheet text-on-accent lg:rounded-t-2xl sticky -top-4 z-10`}>
                {['Personne', 'Fiche VPDive', ...FIELDS.map((f) => (f.key === 'adhesion' ? `Adhésion ${seasonLabel(season)}` : f.title))].map((h) => (
                  <span key={h} className="text-sm font-bold">
                    {h}
                  </span>
                ))}
              </div>
              <ul className="space-y-3 lg:space-y-0 lg:zebra lg:divide-y lg:divide-field-border/40">
                {shown.map((r) => (
                  <PersonRow key={r.p.key} row={r} data={data} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <WriteBar
        data={data}
        selected={selected}
        refreshButton={refreshButton}
        onLog={onLog}
        onPickAll={visibleFixes.length && !writing ? () => setPicked((s) => new Set([...s, ...visibleFixes])) : undefined}
      />
    </div>
  );
}

const GRID = 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_repeat(4,minmax(0,1fr))]';
const EMOJI: Record<Cell['mark'], { sign: string; label: string }> = {
  ok: { sign: '✅', label: 'conforme' },
  missing: { sign: '❌', label: 'absent' },
  diff: { sign: '⚠️', label: 'différent' },
  na: { sign: '·', label: 'sans objet' },
};

/** Une personne : bureau = une ligne de tableau ; écran étroit = une carte, blocs empilés. */
function PersonRow({ row, data }: { row: Row; data: MembershipData }) {
  const { p, match, view, pending, gaps } = row;
  const { choose } = data;
  const vpdiveGaps = gaps.filter((g) => g.field === 'link' || g.field === 'identity');
  return (
    <li className={`card lg:rounded-none lg:last:rounded-b-2xl lg:border-0 lg:shadow-none grid gap-3 lg:gap-4 p-4 lg:px-4 lg:py-3 ${GRID} items-start`}>
      <div className="min-w-0">
        <p className="font-semibold text-ink break-words">{p.name}</p>
        <p className="text-sm text-muted">
          {p.birthDate ? `né le ${frDate(p.birthDate)}` : 'naissance inconnue'}
          {p.email && <span className="block truncate">{p.email}</span>}
          {p.ffessm && <span className="block">{p.ffessm.licence}</span>}
        </p>
      </div>
      <Block title="Fiche VPDive">
        {match.parent ? (
          <p className="text-sm text-muted">{match.why}</p>
        ) : vpdiveGaps.some((g) => g.kind === 'family') ? (
          <FamilyPicker family={row.family} payer={p.payerName} onPick={(uct) => void choose(p, uct, 'parent')} />
        ) : (
          <VpdiveCell match={match} pending={pending} onChoose={(uct) => void choose(p, uct)} />
        )}
        {vpdiveGaps.map((g) => (
          <GapAction key={g.kind} row={row} gap={g} data={data} />
        ))}
      </Block>
      {FIELDS.map((f) => (
        <Block key={f.key} title={f.title}>
          <Item view={view[f.key]} pending={pending} />
          {gaps
            .filter((g) => g.field === f.key)
            .map((g) => (
              <GapAction key={g.kind} row={row} gap={g} data={data} />
            ))}
        </Block>
      ))}
    </li>
  );
}

/** L'action d'un écart dans sa case : la correction à cocher, le cas à faire à la main, et « écart accepté ». */
function GapAction({ row, gap, data }: { row: Row; gap: Gap; data: MembershipData }) {
  const { season, checks, saveCheck, blocked, targets, catalog, picked, setPicked, writing } = data;
  const { key, check } = acceptanceOf(row.p, gap, season, checks);
  const member = row.match.member;
  const fix = gap.fix;
  const why = fix ? blocked(fix) : null;
  const k = fix ? fixKey(row, fix) : '';
  return (
    <div className={`mt-2 pt-2 border-t border-line/60 space-y-1.5 text-sm ${check ? 'opacity-60' : ''}`}>
      {fix && !check && (
        <label className={`flex items-start gap-2 ${why ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={!why && picked.has(k)}
            disabled={!!why || !!writing}
            onChange={() => setPicked((s) => new Set(s.has(k) ? [...s].filter((x) => x !== k) : [...s, k]))}
            className="mt-0.5 w-5 h-5 shrink-0 accent-[var(--fill)] disabled:opacity-40"
          />
          <span className="min-w-0">
            <span className="font-semibold text-ok">{fix.after}</span>
            {fix.kind === 'licence' && <span className="block text-xs text-muted">{fix.refresh ? 'relue à la FFESSM' : 'date saisie'}</span>}
            {fix.kind === 'brevets' && !why && catalog && <span className="block text-xs text-muted">coche {targets(fix).filter((t) => t.level).map((t) => t.level!.name).join(', ')}</span>}
            {why && <span className="block text-xs text-warn">{why}</span>}
          </span>
        </label>
      )}
      {gap.case && gap.field !== 'link' && (
        <p className="text-ink">
          {gap.case.text}{' '}
          {gap.case.kind === 'not-taken' || gap.case.kind === 'unpaid' ? (
            <a href={MON_CLUB} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand underline underline-offset-2">
              Mon Club <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ) : member ? (
            <span className="inline-flex items-center gap-1">
              <a href={VPDIVE_MEMBER(member.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand underline underline-offset-2">
                Fiche VPDive <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <MemberSheetButton member={{ uct: member.id, name: member.name, picture: member.picture }} className="-my-1.5" />
            </span>
          ) : null}
        </p>
      )}
      <AcceptBox check={check} onSave={(checked, comment) => void saveCheck(key, checked, comment, gap.sig)} />
    </div>
  );
}

/** Un élément : une ligne par source qui a quelque chose à dire, avec ✅ ❌ ⚠️. */
function Item({ view, pending }: { view: ItemView; pending: boolean }) {
  const lines = (
    [
      ['HelloAsso', view.helloasso],
      ['FFESSM', view.ffessm],
      ['VPDive', view.vpdive],
    ] as const
  ).filter(([, c]) => c.mark !== 'na' || c.text !== '—');
  if (!lines.length) return <span className="text-sm text-muted">—</span>;
  return (
    <ul className="space-y-0.5 text-sm">
      {lines.map(([source, c]) => (
        <li key={source} className="flex items-baseline gap-1.5 min-w-0">
          <span className="w-16 shrink-0 text-muted">{source}</span>
          {source === 'VPDive' && pending && c.mark === 'na' ? (
            <span role="img" aria-label="lecture en cours" title="lecture en cours" className="shrink-0 w-4 text-center text-muted">
              …
            </span>
          ) : (
            <span role="img" aria-label={EMOJI[c.mark].label} title={EMOJI[c.mark].label} className={`shrink-0 w-4 text-center ${c.mark === 'na' ? 'text-muted' : ''}`}>
              {EMOJI[c.mark].sign}
            </span>
          )}
          <span className={`min-w-0 break-words ${c.mark === 'missing' ? 'text-danger font-medium' : c.mark === 'diff' ? 'text-warn font-medium' : c.mark === 'ok' ? 'text-ink' : 'text-muted'}`}>{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h4 className="label mb-1 lg:hidden">{title}</h4>
      {children}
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
      <span className="text-muted">
        {current === undefined
          ? `Export des ${what}…`
          : current
            ? `FFESSM, ${what} : ${current.rows.length}${current.period ? `, ${current.period.toLowerCase()}` : ''} · déposé par ${current.by} le ${frDate(current.at)}`
            : `FFESSM, ${what} : aucun export déposé`}
        {info && !info.warn && ` · ${info.text}`}
      </span>
      {info?.warn && (
        <span role="alert" className="text-warn font-medium inline-flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4" /> {info.text}
        </span>
      )}
      <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-busy={busy} className="btn btn-quiet sm:h-9 text-sm">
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
