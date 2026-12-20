import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crosshair, Expand, Fish, Keyboard, Map as MapIcon, Navigation2, Pencil, Shrink, Trash2, Undo2, X } from 'lucide-react';
import { DIVE_SITES, type DiveSite } from '../../data/diveSites';
import { depthTicks, legs, profile, summary, type Pt } from '../../lib/diveRoute';
import { Minimap } from '../sites/Minimap';
import { idlePilot, type PilotInput, type Telemetry } from '../sites/pilot';
import { PilotControls } from '../sites/PilotControls';
import { loadSite, siteBuoys, type SiteData } from '../sites/siteData';
import type { CameraState, SceneView } from '../sites/SiteScene';
import { Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import { Page, PageHeader } from '../Page';

const SiteScene = lazy(() => import('../sites/SiteScene').then((m) => ({ default: m.SiteScene })));

const routeKey = (id: string) => `dive-route:${id}`;
const readRoute = (id: string): Pt[] => {
  try {
    const v = JSON.parse(localStorage.getItem(routeKey(id)) ?? '[]');
    return Array.isArray(v) ? v.filter((p) => typeof p?.x === 'number' && typeof p?.y === 'number') : [];
  } catch {
    return [];
  }
};

const fmtDepth = (d: number | null) => (d === null ? 'non relevé' : `${Math.round(d)} m`);
const fmtDeg = (d: number) => `${String(Math.round(d) % 360).padStart(3, '0')}°`;

const SITE_KEY = 'dive-site';

// Bulle des touches : ordinateur seulement, et fermée pour de bon une fois la croix touchée.
const KEYS_HELP_KEY = 'dive-keys-help-seen';
const keysHelpSeen = () => {
  try {
    return localStorage.getItem(KEYS_HELP_KEY) === '1';
  } catch {
    return true;
  }
};
const hasKeyboard = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

/** Les sites de plongée en 3D : relief, parcours tracé sur le fond, suivi segment par segment. */
export function SitesView() {
  const [id, setId] = useState(() => localStorage.getItem(SITE_KEY) ?? DIVE_SITES[0]!.id);
  const site = DIVE_SITES.find((s) => s.id === id) ?? DIVE_SITES[0]!;
  const choose = (next: string) => {
    localStorage.setItem(SITE_KEY, next);
    setId(next);
  };
  // Un site = une scène neuve (relief, bouée, parcours) : la clé remet tout à zéro au changement.
  return <SiteExplorer key={site.id} site={site} onSite={choose} />;
}

function SiteExplorer({ site, onSite }: { site: DiveSite; onSite: (id: string) => void }) {
  const [data, setData] = useState<SiteData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // On arrive sur la carte, on choisit une bouée : l'immersion part de là.
  const [view, setView] = useState<SceneView>('top');
  const [buoy, setBuoy] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const [tracing, setTracing] = useState(false);
  const [route, setRoute] = useState<Pt[]>(() => readRoute(site.id));
  const [follow, setFollow] = useState<number | null>(null);
  const [cam, setCam] = useState<CameraState>({ heading: 0, depth: 0 });
  const heading = cam.heading;
  const [full, setFull] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const pilot = useRef<PilotInput>(idlePilot());
  const telemetry = useRef<Telemetry>({ x: 0, y: 0, heading: 0, depth: 0 });
  const [keyboard] = useState(hasKeyboard);
  const [helpSeen, setHelpSeen] = useState(keysHelpSeen);
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = () => {
    try {
      localStorage.setItem(KEYS_HELP_KEY, '1');
    } catch {
      // Stockage refusé : la bulle reviendra à la prochaine visite, rien de plus.
    }
    setHelpSeen(true);
    setHelpOpen(false);
  };

  useEffect(() => {
    let alive = true;
    loadSite(site.id).then(
      (d) => alive && setData(d),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [site.id, attempt]);

  useEffect(() => localStorage.setItem(routeKey(site.id), JSON.stringify(route)), [site.id, route]);

  // Plein écran : l'API du navigateur quand elle existe, sinon (iPhone) la carte couvre l'écran.
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.fullscreenElement && setFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);
  const toggleFull = async () => {
    const el = frame.current;
    if (!el) return;
    if (document.fullscreenElement) return void (await document.exitFullscreen());
    if (full) return setFull(false);
    if (el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        /* refusé : la carte couvre l'écran à la place */
      }
    }
    setFull(true);
  };

  const legList = useMemo(() => (data ? legs(route, data.terrain, data.meta.heading) : []), [route, data]);
  const totals = useMemo(() => (data ? summary(route, data.terrain) : null), [route, data]);
  const addPoint = useCallback((p: Pt) => setRoute((r) => [...r, p]), []);
  // La même bouée choisie à nouveau : le ROV y retourne (comme Recentrer) ; une autre : il y est posé.
  const pickBuoy = useCallback((i: number) => {
    if (i === buoy) setResetKey((k) => k + 1);
    setBuoy(i);
    setFollow(null);
    setTracing(false);
    setView('dive');
  }, [buoy]);
  const buoys = useMemo(() => (data ? siteBuoys(data.meta) : []), [data]);
  const current = follow !== null ? legList[follow] : undefined;

  return (
    <Page width="medium">
      <PageHeader title="Sites de plongée" />
      <div className="mt-4 flex gap-2 overflow-x-auto">
        {DIVE_SITES.map((s) => (
          <button key={s.id} type="button" aria-pressed={s.id === site.id} onClick={() => onSite(s.id)} className="tab-pill h-10 shrink-0 px-4">
            {s.name}
          </button>
        ))}
      </div>

      <div
        ref={frame}
        className={`${full ? 'fixed inset-0 z-50 rounded-none' : 'relative mt-4 h-[65dvh] min-h-[22rem] rounded-2xl'} overflow-hidden border border-line bg-deep shadow-card [&:fullscreen]:rounded-none`}
      >
        {error ? (
          <div className="p-4">
            <Failure text={error} onRetry={() => (setError(null), setAttempt((n) => n + 1))} look="line" />
          </div>
        ) : !data ? (
          <GabianLoader className="h-full justify-center" label="Chargement du relief…" />
        ) : (
          <Suspense fallback={<GabianLoader className="h-full justify-center" label="Chargement du relief…" />}>
            <SiteScene
              data={data}
              view={view}
              route={route}
              tracing={tracing}
              onAddPoint={addPoint}
              followLeg={follow}
              resetKey={resetKey}
              onCamera={setCam}
              pilotRef={pilot}
              telemetryRef={telemetry}
              buoy={buoy}
              onPickBuoy={pickBuoy}
            />
          </Suspense>
        )}

        {/* Pilotage du ROV, sous les outils (qui restent touchables). */}
        {data && view === 'dive' && !tracing && follow === null && <PilotControls pilotRef={pilot} />}
        {data && view === 'dive' && !tracing && follow === null && keyboard && (helpOpen || !helpSeen) && <KeysHelp onClose={closeHelp} />}

        {/* Boussole : le nord du quadrillage ; la toucher remet le nord en haut, vue de dessus. */}
        <button
          type="button"
          onClick={() => {
            setFollow(null);
            setView('top');
            setResetKey((k) => k + 1);
          }}
          aria-label={`Cap ${heading}°, remettre le nord en haut`}
          className="icon-btn-ring absolute top-3 left-3 shadow-card"
        >
          <Navigation2 className="w-5 h-5 transition-transform" style={{ transform: `rotate(${-heading}deg)` }} fill="currentColor" />
        </button>

        {/* Les outils de la vue, en colonne sous la boussole. */}
        <div className="absolute top-[4.25rem] left-3 flex flex-col gap-2">
          <ToolButton label={full ? 'Quitter le plein écran' : 'Plein écran'} onClick={() => void toggleFull()}>
            {full ? <Shrink className="w-5 h-5" /> : <Expand className="w-5 h-5" />}
          </ToolButton>
          <ToolButton
            label={view === 'top' ? 'Immersion' : 'Carte'}
            onClick={() => setView((v) => (v === 'top' ? 'dive' : 'top'))}
          >
            {view === 'top' ? <Fish className="w-5 h-5" /> : <MapIcon className="w-5 h-5" />}
          </ToolButton>
          <ToolButton label="Recentrer" onClick={() => (setFollow(null), setResetKey((k) => k + 1))}>
            <Crosshair className="w-5 h-5" />
          </ToolButton>
          <ToolButton label={tracing ? 'Terminer le tracé' : 'Tracer un parcours'} active={tracing} onClick={() => (setFollow(null), setTracing((t) => !t))}>
            <Pencil className="w-5 h-5" />
          </ToolButton>
          {keyboard && view === 'dive' && (
            <ToolButton label="Touches du clavier" active={helpOpen || !helpSeen} onClick={() => (helpOpen || !helpSeen ? closeHelp() : setHelpOpen(true))}>
              <Keyboard className="w-5 h-5" />
            </ToolButton>
          )}
        </div>

        {/* En traçant : annuler le dernier point, tout effacer. */}
        {tracing && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-surface/95 shadow-card px-2 py-1.5">
            <span className="px-2 whitespace-nowrap text-sm font-semibold text-brand tabular-nums">{route.length} pt</span>
            <ToolButton label="Annuler le dernier point" onClick={() => setRoute((r) => r.slice(0, -1))} disabled={!route.length}>
              <Undo2 className="w-5 h-5" />
            </ToolButton>
            <ToolButton label="Effacer le parcours" onClick={() => setRoute([])} disabled={!route.length}>
              <Trash2 className="w-5 h-5" />
            </ToolButton>
            <ToolButton label="Terminer le tracé" onClick={() => setTracing(false)}>
              <X className="w-5 h-5" />
            </ToolButton>
          </div>
        )}

        {/* Suivi : le segment courant, en gros. */}
        {current && follow !== null && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-2xl bg-fill text-on-fill shadow-card p-2">
            <ToolButton label="Segment précédent" onClick={() => setFollow((f) => Math.max(0, (f ?? 0) - 1))} disabled={follow === 0} onFill>
              <ChevronLeft className="w-6 h-6" />
            </ToolButton>
            <div className="flex-1 min-w-0 text-center leading-tight">
              <p className="text-sm opacity-80 tabular-nums">
                {follow + 1} / {legList.length}
              </p>
              <p className="text-xl font-bold tabular-nums">
                Cap {fmtDeg(current.compass)} · {Math.round(current.distance)} m
              </p>
              <p className="text-sm tabular-nums">
                {fmtDepth(current.depthFrom)} → {fmtDepth(current.depthTo)}
              </p>
            </div>
            <ToolButton label="Segment suivant" onClick={() => setFollow((f) => Math.min(legList.length - 1, (f ?? 0) + 1))} disabled={follow >= legList.length - 1} onFill>
              <ChevronRight className="w-6 h-6" />
            </ToolButton>
            <ToolButton label="Quitter le suivi" onClick={() => setFollow(null)} onFill>
              <X className="w-5 h-5" />
            </ToolButton>
          </div>
        )}

        {data && view === 'top' && !tracing && follow === null && <DepthLegend credit={data.meta.credit} habitats={!!data.meta.habitat} approx={!!data.meta.approx?.length} />}
        {data && view === 'dive' && (
          <>
            <p className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/35 px-3 py-1 text-lg font-bold text-white tabular-nums pointer-events-none">
              {cam.depth > 0 ? `−${cam.depth}` : cam.depth < 0 ? `+${-cam.depth}` : 0} m
            </p>
            <div className="absolute top-3 right-3">
              <Minimap terrain={data.terrain} buoys={buoys} chosen={buoy} route={route} telemetry={telemetry} onOpen={() => (setFollow(null), setView('top'))} />
            </div>
            {!tracing && follow === null && (
              <p className="absolute left-1/2 -translate-x-1/2 bottom-1 max-w-[11rem] text-center text-[0.625rem] leading-tight text-white/80 pointer-events-none">{data.meta.credit.split(' · ')[0]}</p>
            )}
          </>
        )}
      </div>

      {data && route.length > 1 && totals && (
        <section className="mt-6 card p-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-lg font-bold text-brand">Parcours</h2>
            <span className="text-sm text-ink tabular-nums">
              {Math.round(totals.length)} m · max {fmtDepth(totals.maxDepth)}
            </span>
            <button type="button" onClick={() => (setTracing(false), setFollow(0), frame.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))} className="btn btn-primary ml-auto h-10">
              Suivre
            </button>
          </div>
          <DepthProfile route={route} data={data} />
          <ol className="mt-3 divide-y divide-line">
            {legList.map((l, i) => (
              <li key={i}>
                <button type="button" onClick={() => (setTracing(false), setFollow(i), frame.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))} className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-raised rounded-lg px-1">
                  <span className="w-7 h-7 shrink-0 rounded-full bg-tint text-brand text-sm font-bold inline-flex items-center justify-center tabular-nums">{i + 1}</span>
                  <span className="font-bold text-brand tabular-nums w-14">{fmtDeg(l.compass)}</span>
                  <span className="tabular-nums w-14 text-ink">{Math.round(l.distance)} m</span>
                  <span className="flex-1 min-w-0 text-sm text-muted tabular-nums truncate">
                    {fmtDepth(l.depthFrom)} → {fmtDepth(l.depthTo)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-muted">
            Caps compas, déclinaison {data.meta.heading.declination.toFixed(1).replace('.', ',')}° E ({data.meta.heading.declinationDate.slice(0, 4)}).
          </p>
        </section>
      )}
    </Page>
  );
}

const KEYS_HELP: [string, string][] = [
  ['↑ ↓ · PgUp PgDn', 'Monter, descendre'],
  ['Z S', 'Avancer, reculer'],
  ['Q D · ← →', 'Pivoter'],
];

function KeysHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute top-[4.25rem] left-[4.25rem] flex items-start gap-1 rounded-2xl bg-surface/95 shadow-card py-2 pl-3 pr-1">
      <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 py-1 text-sm">
        {KEYS_HELP.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt className="font-bold text-brand whitespace-nowrap">{keys}</dt>
            <dd className="text-ink whitespace-nowrap">{what}</dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={onClose} aria-label="Fermer" title="Fermer" className="w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-full hover:bg-raised">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

function ToolButton({ label, onClick, active, disabled, onFill, children }: { label: string; onClick: () => void; active?: boolean; disabled?: boolean; onFill?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`${onFill ? 'w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-full hover:bg-fill-hover' : `icon-btn-ring shadow-card ${active ? 'bg-fill text-on-fill border-fill hover:bg-fill-hover' : ''}`} disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

/** Légende des profondeurs, mêmes couleurs que le fond (SiteScene), et la source du relief. */
function DepthLegend({ credit, habitats, approx }: { credit: string; habitats: boolean; approx: boolean }) {
  return (
    <div className="absolute left-3 bottom-3 pointer-events-none">
      <div className="w-fit rounded-xl bg-surface/90 px-2.5 py-1.5 shadow-card">
        <div className="h-2 w-40 rounded-full" style={{ background: 'linear-gradient(90deg, #a8e0e6, #5cbdcc 17%, #0d8aa3 33%, #125c94 50%, #0a3373 75%, #031f54)' }} />
        <div className="mt-0.5 flex justify-between text-[0.6875rem] text-muted tabular-nums w-40">
          <span>0</span>
          <span>20</span>
          <span>40</span>
          <span>60 m</span>
        </div>
        {(habitats || approx) && (
          <div className="mt-1 flex flex-wrap gap-x-3 w-40 text-[0.6875rem] text-muted">
            {habitats && (
              <>
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-sm" style={{ background: '#a868d6' }} />
                  Coralligène
                </span>
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-sm" style={{ background: '#3f9a48' }} />
                  Posidonie
                </span>
              </>
            )}
            {approx && (
              <span className="flex items-center gap-1">
                {/* Les hachures claires en diagonale du relief approché (mapColor, underwater.ts). */}
                <span className="size-2.5 rounded-sm" style={{ background: 'repeating-linear-gradient(135deg, #5cbdcc 0 2px, #95d1dc 2px 4px)' }} />
                Relief approché
              </span>
            )}
          </div>
        )}
      </div>
      <p className="mt-1 text-[0.625rem] text-muted">{credit}</p>
    </div>
  );
}

/** Profil de profondeur du parcours : la distance parcourue en abscisse, la profondeur vers le bas. */
function DepthProfile({ route, data }: { route: Pt[]; data: SiteData }) {
  const p = useMemo(() => profile(route, data.terrain, 2), [route, data]);
  const length = p.at(-1)?.at ?? 0;
  const max = Math.max(10, ...p.map((s) => s.depth ?? 0));
  const W = 600;
  const H = 120;
  const x = (at: number) => (length ? (at / length) * W : 0);
  const y = (d: number) => (d / max) * (H - 8) + 4;
  const pts = p.filter((s) => s.depth !== null).map((s) => `${x(s.at).toFixed(1)},${y(s.depth!).toFixed(1)}`);
  const ticks = depthTicks(max);
  // Le tracé s'étire sur toute la largeur ; les cotes restent en HTML pour ne pas être déformées.
  return (
    <div className="mt-3" role="img" aria-label={`Profil : ${Math.round(length)} m, jusqu’à ${Math.round(max)} m de fond`}>
      <div className="relative h-28">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden>
          {ticks.map((d) => (
            <line key={d} x1={0} x2={W} y1={y(d)} y2={y(d)} className="stroke-line" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          {pts.length > 1 && (
            <>
              <polygon points={`${pts[0]!.split(',')[0]},0 ${pts.join(' ')} ${pts.at(-1)!.split(',')[0]},0`} className="fill-accent-soft" />
              <polyline points={pts.join(' ')} fill="none" className="stroke-brand" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
        {ticks.map((d) => (
          <span key={d} className="absolute right-0 -translate-y-full text-[0.6875rem] text-muted tabular-nums" style={{ top: `${(y(d) / H) * 100}%` }}>
            {d} m
          </span>
        ))}
      </div>
      {/* L'axe des distances, sous le tracé : à ne pas confondre avec les cotes de profondeur. */}
      <p className="mt-0.5 flex items-center gap-2 text-[0.6875rem] text-muted tabular-nums" aria-hidden>
        <span>0</span>
        <span className="h-px flex-1 bg-line" />
        <span>{Math.round(length)} m</span>
      </p>
    </div>
  );
}
