import { useId, useState, type ReactNode } from 'react';
import { useConfirm } from '../../../hooks/useConfirm';
import { acceptanceOf, INSURANCES, sameName, withInsurance, type Fix, type Gap } from '../../../lib/membership';
import { Dialog, DialogHeader } from '../../Dialog';
import { GapLine, PersonName } from './GapLine';
import { LinkPicker } from './pickers';
import { BASE_LABEL, inGroup, isWaiting, jobsFor, openGaps, type Chosen, type Group, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { WriteBar, WriteResults } from './WriteBar';

interface Item {
  id: string;
  r: Row;
  g: Gap & { fix: Fix };
}

/**
 * La fenêtre d'un groupe de colonnes : ce que l'appli peut écrire dans VPDive
 * (avant → après, à cocher), puis les autres différences et les écarts ignorés.
 * Pour le compte : les personnes à relier et celles qui attendent leur inscription.
 */
export function GroupDialog({ group, data, onClose }: { group: Group; data: MembershipData; onClose: () => void }) {
  const { rows, writable, levelsFor, saveCheck, choose, writing, writeJobs, season } = data;
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  /** Cases changées par l'admin, et valeurs choisies dans les listes ; sinon, ce que l'appli propose. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});

  const open = rows.flatMap((r) => openGaps(r, group).map((g) => ({ id: `${r.p.key}|${g.kind}`, r, g })));
  const items = open.filter((x): x is Item => writable(x.g));
  const toLink = open.filter((x) => x.g.field === 'link');
  const others = open.filter((x) => x.g.field !== 'link' && !writable(x.g));
  const ignored = rows.flatMap((r) => r.ignored.filter((g) => inGroup(g, group)).map((g) => ({ id: `${r.p.key}|${g.kind}`, r, g })));
  const waiting = group.key === 'link' ? rows.filter(isWaiting) : [];
  const linked = group.key === 'link' ? rows.filter((r) => r.match.parent || r.match.why.startsWith('choisi')) : [];

  const levelsOf = ({ id, g }: Item) =>
    levelsFor(g.fix).flatMap(({ brevet, options, level }) => {
      const hit = options.find((o) => o.id === (values[`${id}|${brevet}`] ?? level?.id));
      return hit ? [{ id: hit.id, name: hit.name }] : [];
    });
  const ready = (x: Item) => x.g.fix.kind !== 'brevets' || levelsOf(x).length > 0;
  // Retirer une saison ne se coche jamais d'avance : la personne a pu payer autrement que sur HelloAsso.
  const ticked = (x: Item) => ready(x) && (ticks[x.id] ?? x.g.fix.kind !== 'season-unpaid');
  const chosen = items.filter(ticked);

  const write = async () => {
    const removed = chosen.filter((x) => x.g.fix.kind === 'season-unpaid');
    if (removed.length) {
      const ok = await confirm({
        title: `Retirer la saison et passer Invité : ${removed.length} fiche${removed.length > 1 ? 's' : ''} ?`,
        message: removed.map((x) => x.r.p.name).join('\n'),
        confirmLabel: 'Retirer la saison',
        danger: true,
      });
      if (!ok) return;
    }
    const written = await writeJobs(
      jobsFor(
        chosen.map((x): Chosen => {
          const f = x.g.fix;
          if (f.kind === 'brevets') return { r: x.r, f, levels: levelsOf(x) };
          return { r: x.r, f: f.kind === 'insurance' && values[x.id] ? withInsurance(f, values[x.id]!) : f };
        }),
      ),
    );
    // Une autre assurance que celle proposée : c'est décidé pour la saison, ne pas proposer de revenir en arrière.
    for (const x of chosen) {
      if (x.g.fix.kind === 'insurance' && values[x.id] && values[x.id] !== x.g.fix.insurance && written.has(x.r.match.member!.id)) {
        await saveCheck(acceptanceOf(x.r.p, x.g, season, data.checks).key, true, `${values[x.id]} choisie à la main`);
      }
    }
  };

  const sources = group.bases.filter((b) => b !== 'vpdive');
  const allTicked = items.length > 0 && items.filter(ready).every(ticked);
  const empty = !items.length && !toLink.length && !others.length && !ignored.length && !waiting.length && !linked.length;

  return (
    <Dialog label={`adhesions-${group.key}`} onClose={onClose} titleId={titleId} className="sm:max-w-6xl h-dvh sm:h-[90vh]">
      <DialogHeader titleId={titleId} title={group.label} onClose={onClose} />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-6 text-sm">
        {data.loadError && (
          <p role="alert" className="p-3 rounded-2xl bg-danger-soft text-danger">
            {data.loadError}
          </p>
        )}
        <WriteResults data={data} />
        {empty && <p className="py-10 text-center text-muted">Tout est à jour.</p>}
        {items.length > 0 && (
          <Section title="À mettre à jour dans VPDive" count={items.length}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-left">
                <thead className="text-muted">
                  <tr>
                    <th className="w-10 py-1.5">
                      <input type="checkbox" aria-label="Tout cocher" checked={allTicked} disabled={!!writing} onChange={() => setTicks(Object.fromEntries(items.map((x) => [x.id, !allTicked])))} className="w-5 h-5 align-middle accent-[var(--fill)]" />
                    </th>
                    {['Personne', ...sources.map((b) => BASE_LABEL[b]), 'VPDive'].map((t) => (
                      <th key={t} scope="col" className="py-1.5 pr-4 font-normal">
                        {t}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((x) => (
                    <tr key={x.id} className="border-t border-line">
                      <td className="py-2">
                        <input type="checkbox" aria-label={`Cocher ${x.r.p.name}`} checked={ticked(x)} disabled={!!writing || !ready(x)} onChange={(e) => setTicks((t) => ({ ...t, [x.id]: e.target.checked }))} className="w-5 h-5 align-middle accent-[var(--fill)]" />
                      </td>
                      <th scope="row" className="py-2 pr-4 max-w-64 font-normal">
                        <PersonName row={x.r} />
                        {/* Un lien choisi par erreur se voit avant d'écrire. */}
                        {!sameName(x.r.p.name, x.r.match.member!.name) && <span className="block text-muted">fiche « {x.r.match.member!.name} »</span>}
                      </th>
                      {sources.map((b) => (
                        <td key={b} className="py-2 pr-4 text-muted">
                          {x.r.view[group.key][b].text}
                        </td>
                      ))}
                      <td className="py-2 pr-4">
                        <span className="flex flex-wrap items-center gap-2">
                          {x.g.fix.before ? <del className="text-muted">{x.g.fix.before}</del> : <span className="text-muted">Vide</span>}
                          <span aria-hidden>→</span>
                          <NewValue item={x} data={data} values={values} disabled={!!writing} onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))} />
                        </span>
                      </td>
                      <td className="py-2 text-right">
                        <button type="button" onClick={() => void saveCheck(acceptanceOf(x.r.p, x.g, season, data.checks).key, true, '', x.g.sig)} className="btn btn-quiet sm:h-9 text-sm">
                          Ignorer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}
        {toLink.length > 0 && (
          <Section title="À relier à un compte VPDive" count={toLink.length}>
            <People rows={toLink.map((x) => x.r)}>{(r) => <LinkPicker row={r} onChoose={(id, relation) => void choose(r.p, id, relation)} />}</People>
          </Section>
        )}
        {others.length > 0 && (
          <Section title="Autres différences" count={others.length}>
            <ul className="divide-y divide-line">
              {others.map((x) => (
                <GapLine key={x.id} row={x.r} gap={x.g} data={data} />
              ))}
            </ul>
          </Section>
        )}
        {waiting.length > 0 && (
          <Section title="En attente d’inscription" count={waiting.length}>
            <People rows={waiting}>
              {(r) =>
                r.match.why ? (
                  <Undo why={r.match.why} label="Reproposer" onClick={() => void choose(r.p, null)} />
                ) : (
                  <LinkPicker row={r} waiting onChoose={(id, relation) => void choose(r.p, id, relation)} />
                )
              }
            </People>
          </Section>
        )}
        {linked.length > 0 && (
          <Section title="Reliés à la main" count={linked.length}>
            <People rows={linked}>{(r) => <Undo why={`${r.view.link.vpdive.text} · ${r.match.why}`} label="Défaire" onClick={() => void choose(r.p, null)} />}</People>
          </Section>
        )}
        {ignored.length > 0 && (
          <Section title="Ignorés" count={ignored.length}>
            <ul className="divide-y divide-line">
              {ignored.map((x) => (
                <GapLine key={x.id} row={x.r} gap={x.g} data={data} />
              ))}
            </ul>
          </Section>
        )}
      </div>
      {(items.length > 0 || writing) && (
        <div className="shrink-0 px-5 sm:px-6 py-3 border-t border-line">
          <WriteBar data={data} count={new Set(chosen.map((x) => x.r.match.member!.id)).size} onWrite={() => void write()} />
        </div>
      )}
      {confirmDialog}
    </Dialog>
  );
}

/** La valeur à écrire : une liste là où il y a un choix (assurance, niveau VPDive d'un brevet), jamais de saisie libre. */
function NewValue({ item: { id, g }, data, values, disabled, onChange }: { item: Item; data: MembershipData; values: Record<string, string>; disabled: boolean; onChange: (key: string, value: string) => void }) {
  const f = g.fix;
  if (f.kind === 'insurance') {
    return (
      <select aria-label="Assurance" value={values[id] ?? f.insurance} disabled={disabled} onChange={(e) => onChange(id, e.target.value)} className="field sm:h-9 text-sm">
        {INSURANCES.map((i) => (
          <option key={i} value={i}>
            {withInsurance(f, i).after}
          </option>
        ))}
      </select>
    );
  }
  if (f.kind !== 'brevets') return <strong className="text-ink">{f.after}</strong>;
  return (
    <span className="flex flex-col gap-1.5">
      {data.levelsFor(f).map(({ brevet, options, level }) => (
        <label key={brevet} className="flex flex-wrap items-center gap-2">
          <strong className="text-ink">{brevet}</strong>
          {options.length ? (
            <select value={values[`${id}|${brevet}`] ?? level?.id ?? ''} disabled={disabled} onChange={(e) => onChange(`${id}|${brevet}`, e.target.value)} className="field sm:h-9 max-w-80 text-sm">
              <option value="">Ne pas ajouter</option>
              {[...new Map(options.map((o) => [o.id, o])).values()].map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-warn">niveau à choisir dans l’onglet Exports FFESSM</span>
          )}
        </label>
      ))}
    </span>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-base font-semibold text-brand">
        {title} <span className="tabular-nums text-muted font-normal">{count}</span>
      </h3>
      {children}
    </section>
  );
}

function People({ rows, children }: { rows: Row[]; children: (r: Row) => ReactNode }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.p.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
          <div className="w-64 min-w-0">
            <PersonName row={r} />
            <span className="block truncate text-muted">{[r.p.ha && 'HelloAsso', r.p.ffessm && 'FFESSM', r.p.email].filter(Boolean).join(' · ')}</span>
          </div>
          <div className="flex-1 min-w-64">{children(r)}</div>
        </li>
      ))}
    </ul>
  );
}

function Undo({ why, label, onClick }: { why: string; label: string; onClick: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span className="text-muted">{why}</span>
      <button type="button" onClick={onClick} className="btn btn-quiet sm:h-9 text-sm">
        {label}
      </button>
    </span>
  );
}
