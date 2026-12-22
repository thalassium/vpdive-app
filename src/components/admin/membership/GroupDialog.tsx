import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useConfirm } from '../../../hooks/useConfirm';
import { acceptanceOf, INSURANCES, sameName, withInsurance, type Fix, type Gap } from '../../../lib/membership';
import { Dialog, DialogHeader } from '../../Dialog';
import { GapLine, Ignore, Line } from './GapLine';
import { LinkPicker } from './pickers';
import { BASE_LABEL, BASES, inGroup, jobsFor, openGaps, setAside, type Chosen, type Group, type Row } from './shared';
import type { MembershipData } from './useMembershipData';
import { WriteBar, WriteResults } from './WriteBar';

interface Open {
  id: string;
  r: Row;
  g: Gap;
}
interface Item extends Open {
  g: Gap & { fix: Fix };
}

/**
 * La fenêtre d'un groupe de colonnes. Un seul tableau, les mêmes colonnes pour
 * tous les groupes, et les sections toujours dans le même ordre : ce que l'appli
 * écrit dans VPDive (avant → après, à cocher), ce qui se règle ailleurs, ce qui
 * attend, puis ce qui est déjà réglé (replié). Le nombre de personnes des
 * sections ouvertes est le chiffre du titre du groupe.
 */
export function GroupDialog({ group, data, onClose }: { group: Group; data: MembershipData; onClose: () => void }) {
  const { rows, writable, levelsFor, saveCheck, choose, writing, writeJobs, season } = data;
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  /** Cases changées par l'admin, et valeurs choisies dans les listes ; sinon, ce que l'appli propose. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});

  const open: Open[] = rows.flatMap((r) => openGaps(r, group).map((g) => ({ id: `${r.p.key}|${g.kind}`, r, g })));
  const items = open.filter((x): x is Item => writable(x.g));
  /** Le compte : à relier (un compte lui ressemble), à rattacher (un parent a un compte), ou personne (en attente d'inscription). */
  const links = (kind: string) => open.filter((x) => x.g.field === 'link' && x.g.kind === kind);
  const others = open.filter((x) => x.g.field !== 'link' && !writable(x.g));
  const ignored = rows.flatMap((r) => r.ignored.filter((g) => inGroup(g, group)).map((g) => ({ id: `${r.p.key}|${g.kind}`, r, g })));
  const aside = group.key === 'link' ? rows.filter(setAside) : [];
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


  const allTicked = items.length > 0 && items.filter(ready).every(ticked);
  const empty = !open.length && !ignored.length && !aside.length && !linked.length;

  const linkLine = (x: Open) => (
    <Line
      key={x.id}
      row={x.r}
      group={group}
      // L'e-mail aide à reconnaître le compte ; ce n'est pas un écart.
      sub={x.r.p.email && <span className="block truncate text-muted">{x.r.p.email}</span>}
      todo={<LinkPicker row={x.r} onChoose={(id, relation) => void choose(x.r.p, id, relation)} />}
      action={<Ignore row={x.r} gap={x.g} data={data} />}
    />
  );
  const undo = (r: Row, label: string) => (
    <Line
      key={r.p.key}
      row={r}
      group={group}
      todo={<span className="text-muted">{r.match.why}</span>}
      action={
        <button type="button" onClick={() => void choose(r.p, null)} className="btn btn-quiet sm:h-9 text-sm">
          {label}
        </button>
      }
    />
  );

  return (
    <Dialog label={`adhesions-${group.key}`} onClose={onClose} titleId={titleId} className="sm:max-w-7xl max-sm:h-dvh sm:max-h-[90vh]">
      <DialogHeader titleId={titleId} title={group.label} onClose={onClose} />
      {/* Défile dans les deux sens ici, pour que les titres de colonnes restent collés en haut. */}
      <div className="paper flex-1 overflow-auto px-5 sm:px-6 pb-4 space-y-4 text-sm">
        {data.loadError && (
          <p role="alert" className="mt-4 p-3 rounded-2xl bg-danger-soft text-danger">
            {data.loadError}
          </p>
        )}
        <WriteResults data={data} />
        {empty ? (
          <p className="py-10 text-center text-muted">Tout est à jour.</p>
        ) : (
            <table className="w-full min-w-[64rem] table-fixed text-left">
              <colgroup>
                <col className="w-9" />
                <col className="w-[16%]" />
                <col className="w-[12%]" />
                <col className="w-[7%]" />
                <col className="w-[11%]" />
                {/* « À faire » prend le reste : un compte proposé et « Chercher » y tiennent sur une ligne. */}
                <col />
                {/* Deux boutons côte à côte (« Fiche VPDive », « Ignorer ») : les lignes restent basses. */}
                <col className="w-[19%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-surface text-muted">
                <tr>
                  <th className="pt-4 pb-1.5">
                    {items.length > 0 && (
                      <input type="checkbox" aria-label="Tout cocher" checked={allTicked} disabled={!!writing} onChange={() => setTicks(Object.fromEntries(items.map((x) => [x.id, !allTicked])))} className="w-5 h-5 align-middle accent-[var(--fill)]" />
                    )}
                  </th>
                  {['Personne', ...BASES.map((b) => BASE_LABEL[b]), 'À faire'].map((t) => (
                    <th key={t} scope="col" className="pt-4 pb-1.5 pr-4 font-normal">
                      {t}
                    </th>
                  ))}
                  <th scope="col">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <Part title="À mettre à jour dans VPDive" count={items.length}>
                {items.map((x) => (
                  <Line
                    key={x.id}
                    row={x.r}
                    group={group}
                    tick={<input type="checkbox" aria-label={`Cocher ${x.r.p.name}`} checked={ticked(x)} disabled={!!writing || !ready(x)} onChange={(e) => setTicks((t) => ({ ...t, [x.id]: e.target.checked }))} className="w-5 h-5 align-middle accent-[var(--fill)]" />}
                    // Un lien choisi par erreur se voit avant d'écrire.
                    sub={!sameName(x.r.p.name, x.r.match.member!.name) && <span className="block text-muted">fiche « {x.r.match.member!.name} »</span>}
                    todo={
                      <span className="flex flex-wrap items-center gap-2">
                        {x.g.fix.before ? <del className="text-muted">{x.g.fix.before}</del> : <span className="text-muted">Vide</span>}
                        <span aria-hidden>→</span>
                        <NewValue item={x} data={data} values={values} disabled={!!writing} onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))} />
                      </span>
                    }
                    action={<Ignore row={x.r} gap={x.g} data={data} />}
                  />
                ))}
              </Part>
              <Part title="À relier à un compte VPDive" count={links('homonym').length}>
                {links('homonym').map(linkLine)}
              </Part>
              <Part title="En attente de rattachement" count={links('family').length}>
                {links('family').map(linkLine)}
              </Part>
              <Part title="À régler ailleurs" count={others.length}>
                {others.map((x) => (
                  <GapLine key={x.id} row={x.r} gap={x.g} group={group} data={data} />
                ))}
              </Part>
              <Part title="En attente d’inscription" count={links('absent').length}>
                {links('absent').map(linkLine)}
              </Part>
              <Part title="Reliés à la main" count={linked.length} folded>
                {linked.map((r) => undo(r, 'Défaire'))}
              </Part>
              <Part title="Ignorés" count={ignored.length + aside.length} folded>
                {ignored.map((x) => (
                  <GapLine key={x.id} row={x.r} gap={x.g} group={group} data={data} />
                ))}
                {aside.map((r) => undo(r, 'Reproposer'))}
              </Part>
            </table>
        )}
      </div>
      {(items.length > 0 || writing) && (
        <WriteBar data={data} count={new Set(chosen.map((x) => x.r.match.member!.id)).size} onWrite={() => void write()} className="shrink-0 px-5 sm:px-6 border-t border-line" />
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

/** Une section du tableau ; `folded` : repliée d'abord (ce qui est déjà réglé). */
function Part({ title, count, folded, children }: { title: string; count: number; folded?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!folded);
  if (!count) return null;
  const label = (
    <>
      {title} <span className="tabular-nums text-muted font-normal">{count}</span>
    </>
  );
  return (
    <tbody>
      <tr>
        <th colSpan={7} scope="rowgroup" className="pt-5 pb-1.5 text-base font-semibold text-brand">
          {folded ? (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1.5 hover:underline">
              {label} <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          ) : (
            label
          )}
        </th>
      </tr>
      {open && children}
    </tbody>
  );
}
