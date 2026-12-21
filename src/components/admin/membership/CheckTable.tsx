import { Fragment, useState } from 'react';
import { Check as CheckIcon, ChevronDown, X } from 'lucide-react';
import { frDate } from '../../../lib/dates';
import { acceptanceOf, isElsewhere, seasonLabel, type Cell, type Check, type Column, type Gap, type GapTab, type ItemView } from '../../../lib/membership';
import { MemberSheetButton } from '../../member/MemberLink';
import { GapLine, MonClubLink, VpdiveLink } from './GapLine';
import { LinkPicker } from './pickers';
import { FIELD_LABEL, type Row } from './shared';
import type { MembershipData } from './useMembershipData';

const COLUMNS: { key: Column; label: string }[] = [
  { key: 'haAdhesion', label: 'Adhésion' },
  { key: 'haInsurance', label: 'Assurance' },
  { key: 'fedLicence', label: 'Licence' },
  { key: 'fedInsurance', label: 'Assurance' },
  { key: 'fedBrevets', label: 'Brevets' },
];
/** Premier filet d'un bloc : HelloAsso, FFESSM, puis les actions. */
const EDGE = 'border-l border-line';
const edge = (c: Column) => (c === 'haAdhesion' || c === 'fedLicence' ? EDGE : '');

/**
 * Le tableau de contrôle : une ligne par personne, un bloc de colonnes par base
 * de référence, un signe par case (VPDive conforme ou non) et la valeur, l'action
 * de l'onglet à droite.
 * Le détail (valeurs de chaque base, écart par écart) s'ouvre sous la ligne.
 */
export function CheckTable({ tab, rows, data, onWrite }: { tab: GapTab; rows: Row[]; data: MembershipData; onWrite: (row: Row, gaps: Gap[]) => void }) {
  const { season, picked, setPicked, writable, writing } = data;
  const [opened, setOpened] = useState<string | null>(null);
  const pickable = rows.filter((r) => tab === 'fix' && writable(r).length).map((r) => r.p.key);
  const all = pickable.length > 0 && pickable.every((k) => picked.has(k));
  const toggle = (keys: string[], on: boolean) => setPicked((s) => new Set(on ? [...s, ...keys] : [...s].filter((k) => !keys.includes(k))));
  return (
    // Sous 1024 px, le tableau défile de côté ; au-delà, pas de défilement ici, pour que ses titres restent collés en haut de la page.
    <div className="card max-lg:overflow-x-auto">
      <table className="w-full min-w-[60rem] table-fixed text-sm text-left">
        <colgroup>
          <col className="w-12" />
          <col className="w-[19%]" />
          <col className="w-[12%]" />
          <col />
          <col />
          <col />
          <col />
          <col className="w-60 2xl:w-[24.5rem]" />
        </colgroup>
        <thead className="lg:sticky lg:top-16 z-10 bg-bar text-on-bar">
          <tr>
            <th rowSpan={2} className="pl-4 align-bottom pb-2.5 lg:rounded-tl-2xl">
              {pickable.length > 0 && <input type="checkbox" aria-label="Tout cocher" checked={all} disabled={!!writing} onChange={() => toggle(pickable, !all)} className="w-5 h-5 align-middle accent-[var(--fill)]" />}
            </th>
            <th rowSpan={2} scope="col" className="px-3 pb-2.5 align-bottom">
              Personne
            </th>
            <th colSpan={2} scope="colgroup" className={`px-3 pt-2.5 pb-1 ${EDGE}`}>
              HelloAsso
            </th>
            <th colSpan={3} scope="colgroup" className={`px-3 pt-2.5 pb-1 ${EDGE}`}>
              FFESSM
            </th>
            <th rowSpan={2} scope="col" className={`px-3 pb-2.5 align-bottom lg:rounded-tr-2xl ${EDGE}`}>
              Action
            </th>
          </tr>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" className={`px-3 pb-2.5 font-normal ${edge(c.key)}`}>
                {c.key === 'haAdhesion' ? `Adhésion ${seasonLabel(season)}` : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <PersonRow
              key={r.p.key}
              tab={tab}
              row={r}
              data={data}
              open={opened === r.p.key}
              onOpen={() => setOpened(opened === r.p.key ? null : r.p.key)}
              onPick={(on) => toggle([r.p.key], on)}
              onWrite={onWrite}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PersonRow({ tab, row, data, open, onOpen, onPick, onWrite }: { tab: GapTab; row: Row; data: MembershipData; open: boolean; onOpen: () => void; onPick: (on: boolean) => void; onWrite: (row: Row, gaps: Gap[]) => void }) {
  const { season, checks, picked, writable, writing, progress, saveCheck } = data;
  const { p, match, view, columns, pending } = row;
  const ignored = (g: Gap) => !!acceptanceOf(p, g, season, checks).check;
  /** Les écarts que cet onglet montre. */
  const shown = row.gaps.filter((g) => g.field !== 'link' && (ignored(g) ? tab === 'ignored' : tab === (isElsewhere(g) ? 'elsewhere' : 'fix')));
  const fixes = tab === 'fix' ? writable(row) : [];
  const uct = match.member?.id;
  const setIgnored = async (on: boolean) => {
    for (const g of shown) await saveCheck(acceptanceOf(p, g, season, checks).key, on, '', on ? g.sig : undefined);
  };
  /** « Pas dans VPDive » : une décision sur le compte, défaite avec le reste. */
  const aside = tab === 'ignored' && !match.member && !match.parent && !!match.why;
  return (
    <Fragment>
      <tr onClick={(e) => !(e.target as Element).closest('button, a, input') && onOpen()} className={`border-t border-line cursor-pointer hover:bg-raised ${open ? 'bg-raised' : ''}`}>
        <td className="pl-4 py-2.5 align-top">
          {fixes.length > 0 && <input type="checkbox" aria-label={`Cocher ${p.name}`} checked={picked.has(p.key)} disabled={!!writing} onChange={(e) => onPick(e.target.checked)} className="w-5 h-5 mt-0.5 accent-[var(--fill)]" />}
        </td>
        <th scope="row" className="px-3 py-2.5 align-top font-normal">
          <button type="button" aria-expanded={open} onClick={onOpen} className="flex items-start gap-1.5 text-left font-semibold text-ink">
            <ChevronDown aria-hidden className={`w-4 h-4 mt-0.5 shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} />
            <span className="min-w-0 break-words">{p.name}</span>
          </button>
          {tab === 'link' && <p className="pl-5.5 text-muted break-words">{[p.birthDate && `né le ${frDate(p.birthDate)}`, p.email].filter(Boolean).join(' · ')}</p>}
          {aside && <p className="pl-5.5 text-muted break-words first-letter:uppercase">{match.why}</p>}
          {shown.map((g) => g.case && (
            <p key={g.kind} className="pl-5.5 text-warn break-words">
              {g.case.text}
            </p>
          ))}
        </th>
        {COLUMNS.map((c) => (
          <td key={c.key} className={`px-3 py-2.5 align-top ${edge(c.key)}`}>
            <CheckCell check={columns[c.key]} pending={pending} />
          </td>
        ))}
        <td className={`px-3 py-2 align-top ${EDGE}`}>
          {tab === 'link' ? (
            <LinkPicker row={row} onChoose={(id, relation) => void data.choose(p, id, relation)} />
          ) : tab === 'ignored' ? (
            <button type="button" onClick={() => {
                if (aside) void data.choose(p, null);
                void setIgnored(false);
              }}
              className="btn btn-quiet sm:h-9 text-sm">
              Reproposer
            </button>
          ) : (
            shown.length > 0 && (
              <div className="grid 2xl:grid-cols-[1.35fr_1fr] gap-1.5">
                {fixes.length > 0 ? (
                  <button type="button" disabled={!!writing || !!progress} onClick={() => onWrite(row, fixes)} className="btn btn-primary sm:h-9 px-3 text-sm">
                    Mettre à jour VPDive{fixes.length > 1 && ` (${fixes.length})`}
                  </button>
                ) : tab === 'elsewhere' ? (
                  <MonClubLink />
                ) : (
                  uct && <VpdiveLink uct={uct} className="px-3" />
                )}
                <button type="button" onClick={() => void setIgnored(true)} className="btn btn-quiet sm:h-9 px-3 text-sm">
                  Ne plus proposer
                </button>
              </div>
            )
          )}
        </td>
      </tr>
      {open && (
        <tr className="bg-raised">
          <td />
          <td colSpan={7} className="px-3 pb-4">
            <Detail row={row} data={data} onWrite={onWrite} view={view} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function CheckCell({ check, pending }: { check: Check; pending: boolean }) {
  const text = check.text || (pending ? '…' : '–');
  if (check.mark === 'none') return <span className="text-muted line-clamp-2" title={check.text}>{text}</span>;
  const [Icon, tone, label] = check.mark === 'ok' ? [CheckIcon, 'text-ok', 'conforme'] : [X, 'text-danger', 'en écart'];
  return (
    <span className="flex items-start gap-1.5">
      <Icon role="img" aria-label={label} className={`w-5 h-5 shrink-0 ${tone}`} />
      <span className="min-w-0 break-words text-ink line-clamp-3" title={check.text}>
        {text}
      </span>
    </span>
  );
}

const FIELDS = ['adhesion', 'licence', 'insurance', 'brevets'] as const;
const TONE: Record<Cell['mark'], string> = { ok: 'text-ink', missing: 'text-danger', diff: 'text-warn', na: 'text-muted' };

/** Sous la ligne : la personne et son compte, les valeurs de chaque base, puis chaque écart avec ses gestes. */
function Detail({ row, data, view, onWrite }: { row: Row; data: MembershipData; view: Row['view']; onWrite: (row: Row, gaps: Gap[]) => void }) {
  const { p, match, record } = row;
  const m = match.member;
  return (
    <div className="space-y-3 cursor-default">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-muted">Payé ou licencié</dt>
        <dd className="text-ink">{[p.name, p.birthDate && `né le ${frDate(p.birthDate)}`, p.email, p.ffessm?.licence].filter(Boolean).join(' · ')}</dd>
        <dt className="text-muted">Compte VPDive</dt>
        <dd className="text-ink flex flex-wrap items-center gap-x-2">
          {m ? [m.name, record?.birthday && `né le ${frDate(record.birthday)}`, record?.email].filter(Boolean).join(' · ') : null}
          <span className="text-muted">{match.why}</span>
          {match.why.startsWith('choisi') || match.parent ? (
            <button type="button" onClick={() => void data.choose(p, null)} className="underline text-muted hover:text-brand">
              changer
            </button>
          ) : null}
          {m && <MemberSheetButton member={{ uct: m.id, name: m.name, picture: m.picture }} className="-my-2" />}
        </dd>
        {record && (
          <>
            <dt className="text-muted">Niveaux VPDive</dt>
            <dd className="text-ink">{record.levels.join(', ') || 'aucun'}</dd>
          </>
        )}
      </dl>
      <table className="w-full table-fixed text-left">
        <thead className="text-muted">
          <tr>
            <th className="w-28 py-1 font-normal" />
            {['HelloAsso', 'FFESSM', 'VPDive'].map((s) => (
              <th key={s} scope="col" className="py-1 pr-3 font-normal">
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {FIELDS.map((f) => (
            <tr key={f} className="border-t border-line">
              <th scope="row" className="py-1 font-normal text-muted">
                {FIELD_LABEL[f]}
              </th>
              {(['helloasso', 'ffessm', 'vpdive'] as (keyof ItemView)[]).map((s) => (
                <td key={s} className={`py-1 pr-3 break-words ${TONE[view[f][s].mark]}`}>
                  {view[f][s].text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {row.gaps.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {row.gaps.map((g) => (
            <GapLine key={g.kind} row={row} gap={g} data={data} onWrite={onWrite} />
          ))}
        </ul>
      )}
    </div>
  );
}
