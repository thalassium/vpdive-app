import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { vpdive, isSessionLost, isUnavailable } from '../../../services/vpdive';
import { ymd } from '../../../lib/dates';
import { appApi, type FfessmImport } from '../../../services/appApi';
import { applyJob, type WriteJob } from '../../../services/memberWriter';
import {
  brevetTarget,
  acceptanceOf,
  gapsOf,
  checksOf,
  tabsOf,
  linkFor,
  attachedView,
  familyCandidates,
  lackingBrevets,
  arbitrageCases,
  quickFixes,
  brevetsByLicence,
  buildPeople,
  candidatesFor,
  strongCandidates,
  matchPerson,
  seasonOf,
  viewOf,
  type BrevetMap,
  type CaseCheck,
  type Gap,
  type GapTab,
  type Capacity,
  type Fix,
  type FfessmBrevet,
  type HaItem,
  type LinkChoice,
  type Person,
  type VpMember,
  type VpIndexEntry,
  type VpRecord,
} from '../../../lib/membership';
import { message } from '../../../lib/errors';
import { docsStatusCache, recordCache } from '../memberCache';
import type { Row } from './shared';

/** Erreurs d'affilée avant de s'arrêter ; VPDive indisponible (pare-feu, réseau) : tout de suite. */
const MAX_FAILURES = 3;

interface Options {
  /** Pour les onglets : personnes à relier ou à corriger, et export FFESSM manquant ou vide pour la saison. */
  onStatus?: (status: { open: number; exportsMissing: boolean }) => void;
  /** Écriture dans VPDive en cours ou finie : on ne quitte pas l'écran sans confirmer. */
  onWriting?: (busy: boolean) => void;
  /** Rempli ici : à appeler après une validation dans « À traiter », la fiche de ce membre est relue. */
  forgetRef?: { current: ((uct: string) => void) | null };
}

/**
 * Données du rapprochement et des exports, lues une fois et gardées
 * tant que l'écran est ouvert : HelloAsso, exports FFESSM, annuaire et fiches
 * VPDive (une à une, gardées 6 h), rapprochements et validations manuelles. Et
 * l'écriture des corrections, qui continue quand on change d'onglet.
 */
export function useMembershipData({ onStatus, onWriting, forgetRef }: Options) {
  // Une seule saison : celle en cours (l'export FFESSM déposé est celui de la saison), d'après la date locale.
  const season = useMemo(() => seasonOf(ymd(new Date())), []);
  const [items, setItems] = useState<HaItem[] | null>(null);
  const [haError, setHaError] = useState<string | null>(null);
  const [ffessm, setFfessm] = useState<FfessmImport | null | undefined>(undefined);
  const [brevetsImport, setBrevetsImport] = useState<FfessmImport<FfessmBrevet> | null | undefined>(undefined);
  const brevets = useMemo(() => (brevetsImport ? brevetsByLicence(brevetsImport.rows) : null), [brevetsImport]);
  /** Correspondance des brevets choisie par les admins (onglet Exports FFESSM). */
  const [brevetMap, setBrevetMap] = useState<BrevetMap>({});
  const [directory, setDirectory] = useState<VpMember[] | null>(null);
  /** Licence, e-mail et naissance de chaque compte VPDive, lus en une fois ; [] si l'export a échoué (rapprochement par le nom). */
  const [index, setIndex] = useState<VpIndexEntry[] | null>(null);
  const [links, setLinks] = useState<Record<string, LinkChoice> | null>(null);
  const [records, setRecords] = useState<Record<string, VpRecord>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Personnes cochées (Person.key) : leurs corrections s'écrivent en un lot. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** Écarts ignorés, partagés entre admins. */
  const [checks, setChecks] = useState<Record<string, CaseCheck>>({});
  /** Référentiel des niveaux VPDive (identifiants à écrire pour les brevets) : dit aussi quelles corrections sont possibles. */
  const [catalog, setCatalog] = useState<Capacity[] | null>(null);
  /** Écriture en cours dans VPDive, et ce qu'elle a donné fiche par fiche. */
  const [writing, setWriting] = useState<{ done: number; total: number; name: string } | null>(null);
  const [results, setResults] = useState<{ uct: string; name: string; ok: boolean; message: string; warning?: string }[]>([]);
  const stopWriting = useRef(false);
  /** Compte rendu des écritures, ramené à l'écran à la fin du lot. */
  const resultsRef = useRef<HTMLElement>(null);

  // Une fois : exports FFESSM, correspondance des brevets, membres VPDive, rapprochements choisis.
  useEffect(() => {
    appApi.ffessmImport().then(setFfessm, (e) => isSessionLost(e) || setLoadError(message(e)));
    appApi.ffessmBrevets().then(setBrevetsImport, (e) => isSessionLost(e) || setLoadError(message(e)));
    appApi.brevetMap().then(setBrevetMap, (e) => isSessionLost(e) || setLoadError(message(e)));
    appApi.memberLinks().then(setLinks, (e) => isSessionLost(e) || setLoadError(message(e)));
    appApi.arbitrageChecks().then(setChecks, (e) => isSessionLost(e) || setLoadError(message(e)));
    vpdive.fetchMemberDirectory().then(setDirectory, (e) => isSessionLost(e) || setLoadError(message(e)));
    appApi.vpdiveIndex().then(setIndex, (e) => {
      if (isSessionLost(e)) return;
      setIndex([]);
      setLoadError(`Export des membres VPDive indisponible, rapprochement par le nom seulement : ${message(e)}`);
    });
  }, []);

  // Une lecture : les identifiants des niveaux à cocher pour les brevets.
  useEffect(() => {
    vpdive.capacities().then(setCatalog, (e) => isSessionLost(e) || setLoadError(message(e)));
  }, []);

  // Écran quitté en pleine écriture (démontage) : le lot s'arrête après la fiche en cours.
  const busy = !!writing;
  const writingCb = useRef(onWriting);
  writingCb.current = onWriting;
  useEffect(() => writingCb.current?.(busy), [busy]);
  useEffect(
    () => () => {
      stopWriting.current = true;
      writingCb.current?.(false);
    },
    [],
  );

  const loadHelloasso = useCallback(() => {
    setItems(null);
    setHaError(null);
    appApi.helloasso(season).then(setItems, (e) => isSessionLost(e) || setHaError(message(e)));
  }, [season]);
  useEffect(loadHelloasso, [loadHelloasso]);

  const people = useMemo(() => (items && ffessm !== undefined ? buildPeople(items, ffessm?.rows ?? [], season) : null), [items, ffessm, season]);

  // Homonymes et famille dans l'annuaire, une fois par personne : pas à chaque fiche lue.
  // Le compte trouvé par la licence, l'e-mail ou la naissance (une seule fiche à lire) ; sinon les homonymes de l'annuaire.
  const near = useMemo(
    () => {
      if (!people || !directory || !index) return [];
      const surnames = Object.fromEntries(index.map((m) => [m.uct, m.lastName]));
      return people.map((p) => { const strong = strongCandidates(p, index); return { found: strong.length ? strong : candidatesFor(p, directory), family: familyCandidates(p, directory, surnames) }; });
    },
    [people, directory, index],
  );

  // Fiches VPDive à lire : le membre choisi, sinon les homonymes possibles.
  const wanted = useMemo(() => {
    if (!people || !directory || !links || !index) return [];
    const ids = new Set<string>();
    const known = new Set(directory.map((m) => m.id));
    for (const [i, p] of people.entries()) {
      const link = linkFor(p, links, season)?.link;
      // Un choix vers un membre sorti de l'annuaire (« choix obsolète ») : on relit les homonymes.
      if (link && (link.uct === 'none' || known.has(link.uct))) {
        if (link.uct !== 'none') ids.add(link.uct);
      } else for (const m of near[i]!.found) ids.add(m.id);
    }
    return [...ids];
  }, [people, directory, links, index, season, near]);

  const run = useRef(0);
  /** Lit les fiches ; `fresh` : sans le cache (après des corrections ou des validations). */
  const readRecords = useCallback(async (ids: string[], fresh = false) => {
    const id = ++run.current;
    setReadError(null);
    const cached: Record<string, VpRecord> = {};
    const todo: string[] = [];
    for (const u of ids) {
      const c = fresh ? null : recordCache.read(u);
      if (c) cached[u] = c;
      else todo.push(u);
    }
    setRecords((r) => ({ ...r, ...cached }));
    if (!todo.length) return setProgress(null);
    let failures = 0;
    for (const [i, u] of todo.entries()) {
      if (run.current !== id) return;
      setProgress({ done: i, total: todo.length });
      try {
        const record = await vpdive.memberRecord(u, { fresh, priority: 'low' });
        if (run.current !== id) return;
        recordCache.write(u, record);
        setRecords((r) => ({ ...r, [u]: record }));
        failures = 0;
      } catch (e) {
        if (isSessionLost(e)) return;
        if (++failures >= MAX_FAILURES || isUnavailable(e)) {
          setReadError(`VPDive ne répond plus aux lectures de fiches (${message(e)}).`);
          setProgress(null);
          return;
        }
      }
    }
    if (run.current === id) setProgress(null);
  }, []);
  useEffect(() => {
    const missing = wanted.filter((u) => !records[u]);
    if (missing.length && !progress && !readError) void readRecords(missing);
    // On relance seulement quand la liste à lire change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );

  // Validation à l'étape 1 (document, saison, licence…) : la fiche gardée ici est périmée. Elle est
  // oubliée tout de suite et relue sans cache, dès que la lecture en cours (s'il y en a une) est finie.
  const stale = useRef(new Set<string>());
  const [staleTick, setStaleTick] = useState(0);
  useEffect(() => {
    if (!forgetRef) return;
    forgetRef.current = (uct) => {
      stale.current.add(uct);
      setRecords(({ [uct]: _, ...rest }) => rest);
      setStaleTick((n) => n + 1);
    };
    return () => {
      forgetRef.current = null;
    };
  }, [forgetRef]);
  useEffect(() => {
    if (progress || !stale.current.size) return;
    const ids = [...stale.current].filter((u) => wanted.includes(u));
    stale.current.clear();
    if (ids.length) void readRecords(ids, true);
  }, [staleTick, progress, wanted, readRecords]);

  const rows = useMemo<Row[]>(() => {
    if (!people || !directory || !links || !index) return [];
    return people.map((p, i) => {
      const { found, family: kin } = near[i]!;
      const link = linkFor(p, links, season)?.link;
      const match = matchPerson(p, directory, records, link, found);
      const record = match.member ? (records[match.member.id] ?? null) : null;
      const cands = link && !match.obsolete ? [] : found;
      // Mineur rattaché au compte d'un parent : pas de fiche à lire, ce n'est pas un écart.
      const base = viewOf(p, record, season, brevets, brevetMap);
      const view = match.parent ? attachedView(base, match.parent.name) : base;
      const fixes = quickFixes(p, match, record, season, lackingBrevets(p, record, brevets, brevetMap));
      const family = match.status === 'missing' && !match.why ? kin : [];
      const cases = arbitrageCases(p, match, record, view, season, family);
      const columns = checksOf(p, record, view, season);
      const gaps = gapsOf({ match, view, columns, fixes, cases });
      const own = tabsOf(gaps, (g) => !!acceptanceOf(p, g, season, checks).check);
      // « Pas dans VPDive » est une décision, pas une fiche à jour : elle se défait dans Ignorés.
      const tabs: GapTab[] = match.status === 'missing' && match.why && !match.parent ? [...own.filter((t) => t !== 'ok' && t !== 'ignored'), 'ignored'] : own;
      return { p, match, record, view, columns, family, gaps, tabs, pending: cands.some((m) => !records[m.id]) || (!!match.member && !record) };
    });
  }, [people, directory, links, index, records, season, brevets, brevetMap, near, checks]);

  // Brevets : le niveau VPDive à cocher, quand il n'y en a qu'un possible.
  const targets = (f: Fix) => (f.brevets ?? []).map((b) => ({ brevet: b, level: catalog ? brevetTarget(b, brevetMap, catalog) : null }));
  /** Pourquoi une correction ne peut pas s'écrire (case grisée), sinon null. */
  const blocked = (f: Fix): string | null => {
    if (f.kind === 'licence' && !f.licenceId) return 'licence sans identifiant VPDive : à faire à la main';
    if (f.kind !== 'brevets') return null;
    if (!catalog) return 'lecture du référentiel des niveaux…';
    return targets(f).some((t) => t.level) ? null : 'niveau VPDive à choisir dans l’onglet Exports FFESSM';
  };
  /** Les écarts que l'appli peut écrire dans VPDive, ni ignorés ni bloqués. */
  const writable = (r: Row) => r.gaps.filter((g): g is Gap & { fix: Fix } => !!g.fix && !blocked(g.fix) && !acceptanceOf(r.p, g, season, checks).check);

  const open = rows.filter((r) => r.tabs.includes('link') || r.tabs.includes('fix')).length;
  const exportsMissing = ffessm === null || brevetsImport === null || (!!ffessm && !ffessm.rows.some((r) => r.season === season));
  useEffect(() => onStatus?.({ open, exportsMissing }), [open, exportsMissing, onStatus]);

  const choose = async (p: Person, uct: string | null, relation?: 'parent') => {
    try {
      if (uct === null) {
        // Annuler : sous la clé `lic:` et sous l'ancienne clé HelloAsso, sinon l'ancien choix reviendrait.
        let next = links ?? {};
        for (const key of [p.key, p.haKey]) if (key && next[key]) next = await appApi.setMemberLink(key, null);
        setLinks(next);
        return;
      }
      setLinks(await appApi.setMemberLink(p.key, uct, relation));
    } catch (e) {
      if (!isSessionLost(e)) setLoadError(message(e));
    }
  };
  /** Relit sans cache les fiches des membres reconnus (après corrections ou validations). */
  const refresh = () => void readRecords([...new Set(rows.map((r) => r.match.member?.id).filter((x): x is string => !!x))], true);

  const loading = !people || !directory || !links || !index;

  /** « Arrêter » la lecture des fiches. */
  const stopReading = () => {
    run.current++;
    setProgress(null);
    setReadError('Lecture arrêtée.');
  };
  /** « Reprendre » : les fiches pas encore lues. */
  const resumeReading = () => void readRecords(wanted.filter((u) => !records[u]));

  /** Écrit les corrections, une fiche après l'autre ; s'arrête au premier problème. */
  const writeJobs = async (jobs: WriteJob[]) => {
    setResults([]);
    stopWriting.current = false;
    const ids = new Set((catalog ?? []).map((c) => c.id));
    for (const [i, job] of jobs.entries()) {
      if (stopWriting.current) break;
      setWriting({ done: i, total: jobs.length, name: job.name });
      try {
        const res = await applyJob(job, season, ids);
        if (res.after) {
          recordCache.write(job.uct, res.after);
          // La relance des inscrits relit saisons et licences corrigées, sans attendre l'expiration du cache.
          docsStatusCache.forget(job.uct);
          setRecords((rs) => ({ ...rs, [job.uct]: res.after! }));
        }
        setResults((rs) => [...rs, { uct: job.uct, name: job.name, ok: res.ok, message: res.message, ...(res.warning ? { warning: res.warning } : {}) }]);
        // Au premier problème, on s'arrête : à regarder avant de continuer.
        if (!res.ok) break;
      } catch (e) {
        if (isSessionLost(e)) break;
        setResults((rs) => [...rs, { uct: job.uct, name: job.name, ok: false, message: message(e) }]);
        break;
      }
    }
    setWriting(null);
    requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  /** « Arrêter après cette fiche ». */
  const stopAfterCurrent = () => {
    stopWriting.current = true;
  };

  /** Ignorer un écart (ou le reproposer, le commenter) ; `sig` : les valeurs vues, l'écart revient si elles changent. */
  const saveCheck = async (key: string, checked: boolean | undefined, comment: string, sig?: string) => {
    try {
      setChecks(await appApi.setArbitrageCheck(key, checked, comment, sig));
    } catch (e) {
      if (!isSessionLost(e)) setLoadError(message(e));
    }
  };

  return {
    season,
    ffessm,
    setFfessm,
    brevetsImport,
    setBrevetsImport,
    brevetMap,
    setBrevetMap,
    catalog,
    checks,
    records,
    progress,
    readError,
    rows,
    loading,
    haError,
    loadError,
    loadHelloasso,
    targets,
    blocked,
    writable,
    choose,
    refresh,
    saveCheck,
    stopReading,
    resumeReading,
    picked,
    setPicked,
    writing,
    busy,
    results,
    setResults,
    resultsRef,
    writeJobs,
    stopAfterCurrent,
  };
}

export type MembershipData = ReturnType<typeof useMembershipData>;
