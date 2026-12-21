import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, Search } from 'lucide-react';
import { Page, PageHeader } from '../Page';
import { Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import { Dialog, DialogHeader } from '../Dialog';
import { Tab, TabList, TabPanel } from '../Tabs';
import { BBOX, GROUPS, RARITY, photoUrl, rarities, searchSpecies, type Group, type Rarity, type Species, type SpeciesData } from '../../lib/species';
import { message } from '../../lib/errors';
// Fichier à part (empreinte dans le nom, gardé en cache par le navigateur) : lu à l'ouverture de l'écran seulement.
import speciesUrl from '../../data/species.json?url';

let loading: Promise<SpeciesData> | null = null;
const loadSpecies = () =>
  (loading ??= fetch(speciesUrl)
    .then((r) => (r.ok ? (r.json() as Promise<SpeciesData>) : Promise.reject(new Error(`Liste des espèces indisponible (${r.status})`))))
    .catch((e: unknown) => {
      loading = null;
      throw e;
    }));

/** Identification des espèces : recherche, puis grands groupes → familles → espèces → fiche. */
export function IdentificationView({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<SpeciesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<Group>('Poissons');
  const [family, setFamily] = useState<number | null>(null);
  const [open, setOpen] = useState<Species | null>(null);
  const id = useId();

  const read = () => loadSpecies().then(setData, (e: unknown) => setError(message(e)));
  useEffect(() => void read(), []);
  const retry = () => {
    setError(null);
    void read();
  };

  // Les familles du groupe, de la plus observée à la moins observée, avec leurs espèces.
  const families = useMemo(() => {
    const by = new Map<number, Species[]>();
    for (const s of data?.species ?? []) if (s.group === group) by.set(s.fam, [...(by.get(s.fam) ?? []), s]);
    return [...by.entries()].map(([fam, list]) => ({ fam, list, obs: list.reduce((n, s) => n + s.obs, 0) })).sort((a, b) => b.obs - a.obs);
  }, [data, group]);
  const rarity = useMemo(() => rarities(data?.species ?? []), [data]);
  const results = useMemo(() => (data ? searchSpecies(query, data) : []), [data, query]);
  const famName = (fam: number) => data?.families[fam];
  const current = families.find((f) => f.fam === family);

  const back = (
    <button type="button" onClick={current ? () => setFamily(null) : onBack} aria-label={current ? 'Retour aux familles' : 'Retour à Environnement'} className="icon-btn">
      <ArrowLeft className="w-5 h-5" />
    </button>
  );

  return (
    <Page width="medium">
      <PageHeader title="Identification" start={back} />
      <div className="relative mt-3">
        <Search className="w-4 h-4 text-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Nom français, scientifique ou famille…"
          aria-label="Rechercher une espèce"
          className="field w-full pl-11 pr-4 text-base"
        />
      </div>

      {error ? (
        <div className="mt-4">
          <Failure text={error} onRetry={retry} />
        </div>
      ) : !data ? (
        <GabianLoader className="py-16" />
      ) : query.trim() ? (
        <div className="mt-4">
          {results.length === 0 ? <p className="py-10 text-center text-muted">Aucune espèce ne correspond.</p> : <SpeciesList list={results} famName={famName} rarity={rarity} onOpen={setOpen} />}
        </div>
      ) : (
        <>
          <TabList label="Groupes" className="mt-4 -mx-4 px-4 flex gap-1 overflow-x-auto">
            {GROUPS.map((g) => (
              <Tab
                key={g}
                id={`${id}-tab-${g}`}
                controls={`${id}-panel`}
                selected={g === group}
                onSelect={() => {
                  setGroup(g);
                  setFamily(null);
                }}
                className="px-3 shrink-0 whitespace-nowrap"
              >
                {g}
              </Tab>
            ))}
          </TabList>
          <TabPanel id={`${id}-panel`} labelledBy={`${id}-tab-${group}`} className="mt-4">
            {current ? (
              <>
                <h2 className="text-lg font-semibold text-brand">
                  {famName(current.fam)?.fr ?? famName(current.fam)?.name} <span className="text-muted font-normal italic">{famName(current.fam)?.fr && famName(current.fam)?.name}</span>
                </h2>
                <div className="mt-2">
                  <SpeciesList list={current.list} famName={famName} rarity={rarity} onOpen={setOpen} />
                </div>
              </>
            ) : (
              <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {families.map(({ fam, list }) => {
                  const f = famName(fam);
                  return (
                    <li key={fam}>
                      <button
                        type="button"
                        onClick={() => setFamily(fam)}
                        className="group relative block w-full h-28 sm:h-32 rounded-2xl overflow-hidden text-left border border-line bg-band focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <img src={photoUrl(list[0]!.photo, 'small')} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                        <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                        <span className="absolute inset-x-0 bottom-0 p-2.5">
                          <span className="block font-bold text-white leading-snug line-clamp-2">{f?.fr ?? f?.name}</span>
                          <span className="block truncate text-[0.8125rem] text-white/85">
                            {f?.fr && <i>{f.name} · </i>}
                            {list.length} esp.
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </TabPanel>
        </>
      )}
      {data && <p className="mt-6 text-xs text-muted">Photos et noms : contributeurs iNaturalist (licences Creative Commons, crédit sur chaque fiche). Espèces : OBIS.</p>}
      {open && <SpeciesSheet species={open} family={famName(open.fam)} rarity={rarity.get(open.id)} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function SpeciesList({
  list,
  famName,
  rarity,
  onOpen,
}: {
  list: Species[];
  famName: (fam: number) => { name: string; fr?: string } | undefined;
  rarity: Map<number, Rarity>;
  onOpen: (s: Species) => void;
}) {
  return (
    <ul className="divide-y divide-line">
      {list.map((s) => (
        <li key={s.id}>
          <button type="button" onClick={() => onOpen(s)} className="w-full flex items-center gap-3 py-2 px-1 text-left hover:bg-raised rounded-lg">
            <img src={photoUrl(s.photo, 'square')} alt="" loading="lazy" className="w-14 h-14 shrink-0 rounded-lg object-cover bg-raised" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-ink truncate">{s.fr ?? <i>{s.name}</i>}</span>
              {s.fr && <i className="block text-sm text-muted truncate">{s.name}</i>}
              <span className="block text-sm text-muted truncate">{famName(s.fam)?.fr ?? famName(s.fam)?.name}</span>
            </span>
            <RarityGauge rarity={rarity.get(s.id)} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Jauge verticale de fréquence d'observation, lettre de rareté dessous. */
function RarityGauge({ rarity }: { rarity?: Rarity }) {
  if (!rarity) return null;
  return (
    <span className="shrink-0 flex flex-col items-center gap-0.5 w-5">
      <span aria-hidden className="relative w-2 h-10 rounded-full bg-raised border border-line overflow-hidden">
        <span className="absolute inset-x-0 bottom-0 bg-fill" style={{ height: `${rarity.level * 100}%` }} />
      </span>
      <span aria-hidden className="text-xs font-bold text-muted leading-none">
        {rarity.letter}
      </span>
      <span className="sr-only">{RARITY[rarity.letter]}</span>
    </span>
  );
}

type Wiki = { text: string; url: string } | null;
type Summary = { wiki: Wiki } | { error: true };
const summaries = new Map<string, Promise<Wiki>>();
/** Le résumé de l'article Wikipédia en français (null : pas d'article à ce nom). */
const summaryOf = (name: string) => {
  let p = summaries.get(name);
  if (!p) {
    p = fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, '_'))}`, { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { type?: string; extract?: string; content_urls?: { desktop?: { page?: string } } } | null) =>
        j?.type === 'standard' && j.extract && j.content_urls?.desktop?.page ? { text: j.extract, url: j.content_urls.desktop.page } : null,
      );
    p.catch(() => summaries.delete(name));
    summaries.set(name, p);
  }
  return p;
};

function SpeciesSheet({ species: s, family, rarity, onClose }: { species: Species; family?: { name: string; fr?: string }; rarity?: Rarity; onClose: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const titleId = useId();
  useEffect(() => {
    let live = true;
    summaryOf(s.name).then(
      (wiki) => live && setSummary({ wiki }),
      () => live && setSummary({ error: true }),
    );
    return () => {
      live = false;
    };
  }, [s.name]);
  const link = 'inline-flex items-center gap-1.5 font-semibold text-brand underline underline-offset-2';

  return (
    <Dialog label="species" onClose={onClose} titleId={titleId} className="sm:max-w-xl h-dvh sm:h-auto sm:max-h-[90vh]">
      <DialogHeader titleId={titleId} title={s.fr ?? <i>{s.name}</i>} onClose={onClose} />
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <figure>
          <img src={photoUrl(s.photo, 'medium')} alt={s.fr ?? s.name} className="w-full max-h-[50vh] object-cover bg-raised" />
          <figcaption className="px-5 sm:px-6 pt-1 text-xs text-muted">{s.credit}, via iNaturalist</figcaption>
        </figure>
        <div className="px-5 sm:px-6 py-4 space-y-3">
          <div>
            {s.fr && <p className="italic text-lg text-ink">{s.name}</p>}
            <p className="text-muted">
              {s.group} · {family?.fr ? `${family.fr} (${family.name})` : family?.name}
            </p>
          </div>
          {!summary ? (
            <GabianLoader className="py-4" />
          ) : 'error' in summary ? (
            <p className="text-muted">Résumé indisponible.</p>
          ) : (
            summary.wiki && (
              <p className="text-ink">
                {summary.wiki.text}{' '}
                <span className="text-xs text-muted">
                  (
                  <a href={summary.wiki.url} target="_blank" rel="noreferrer" className="underline">
                    Wikipédia
                  </a>
                  , CC BY-SA)
                </span>
              </p>
            )
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
            <a href={`https://doris.ffessm.fr/content/search?SearchText=${encodeURIComponent(s.name)}`} target="_blank" rel="noreferrer" className={link}>
              Voir sur DORIS <ExternalLink className="w-4 h-4" />
            </a>
            <a href={`https://www.inaturalist.org/taxa/${s.id}`} target="_blank" rel="noreferrer" className={link}>
              Voir sur iNaturalist <ExternalLink className="w-4 h-4" />
            </a>
          </div>
          <div className="flex items-center gap-3 pt-1 text-sm text-muted">
            {rarity && (
              <>
                <span aria-hidden className="relative w-16 h-2 shrink-0 rounded-full bg-raised border border-line overflow-hidden">
                  <span className="absolute inset-y-0 left-0 bg-fill" style={{ width: `${rarity.level * 100}%` }} />
                </span>
                <span>
                  <b className="text-ink">{rarity.letter}</b> {RARITY[rarity.letter]}
                </span>
                <span aria-hidden>·</span>
              </>
            )}
            {/* Mêmes filtres que le compte de species-build : zone, observations validées avec photo. */}
            <a href={`https://www.inaturalist.org/observations?taxon_id=${s.id}&${BBOX}&quality_grade=research&photos=true`} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {s.obs.toLocaleString('fr-FR')} observations
            </a>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
