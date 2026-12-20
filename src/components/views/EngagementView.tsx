import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { Page, PageHeader } from '../Page';
import { Avatar } from '../Avatar';
import { EmptyCard, Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import { ProjectCover } from '../engagement/ProjectCover';
import { communityApi, type Person, type ThemeMembers, type WorkGroup } from '../../services/communityApi';
import { message } from '../../lib/errors';
import { THEMES, themeOf, type ThemeId } from '../../lib/themes';

const THEME_KEY = 'engagementTheme';
const readTheme = (): ThemeId | null => {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return THEMES.some((t) => t.id === v) ? (v as ThemeId) : null;
  } catch {
    return null;
  }
};

/**
 * Onglet Engagement : les thèmes du club (on les rejoint) et leurs projets en
 * mosaïque. Tout membre crée un projet ; un projet avec visuel prend plus de place.
 */
export function EngagementView({
  groups,
  themes,
  error,
  me,
  onRetry,
  onOpen,
  onCreate,
  onThemes,
  onSessionLost,
}: {
  groups: WorkGroup[] | null;
  themes: ThemeMembers[] | null;
  error: string | null;
  me: Person;
  onRetry: () => void;
  onOpen: (g: WorkGroup) => void;
  onCreate: (theme: ThemeId | null) => void;
  /** Thèmes (et projets, quand on quitte un thème) relus après un changement. */
  onThemes: (r: { themes: ThemeMembers[]; groups?: WorkGroup[] }) => void;
  onSessionLost: (e: unknown) => boolean;
}) {
  const [busyTheme, setBusyTheme] = useState(false);
  const [themeError, setThemeError] = useState<string | null>(null);
  const toggleTheme = async (id: ThemeId, join: boolean) => {
    setBusyTheme(true);
    setThemeError(null);
    try {
      onThemes(await communityApi.theme(id, join));
    } catch (e) {
      if (!onSessionLost(e)) setThemeError(message(e));
    } finally {
      setBusyTheme(false);
    }
  };
  const [filter, setFilterState] = useState<ThemeId | null>(readTheme);
  const setFilter = (t: ThemeId | null) => {
    setFilterState(t);
    try {
      if (t) localStorage.setItem(THEME_KEY, t);
      else localStorage.removeItem(THEME_KEY);
    } catch {
      // Navigation privée : le choix dure le temps de la visite.
    }
  };
  const mine = (g: WorkGroup) => g.members.some((m) => m.uct === me.uct);
  const inTheme = (id: ThemeId) => !!themes?.find((t) => t.id === id)?.members.some((m) => m.uct === me.uct);
  const shown = groups?.filter((g) => !filter || g.themeId === filter) ?? null;
  // Mes projets d'abord, puis ceux qui ont un visuel.
  const sorted = shown ? [...shown].sort((a, b) => Number(mine(b)) - Number(mine(a)) || Number(!!b.cover) - Number(!!a.cover)) : null;
  const current = filter ? THEMES.find((t) => t.id === filter) : undefined;
  const currentMembers = filter ? (themes?.find((t) => t.id === filter)?.members ?? []) : [];

  const createButton = (
    <button type="button" onClick={() => onCreate(filter)} aria-label="Nouveau projet" title="Nouveau projet" className="icon-btn-ring bg-fill text-on-fill border-fill hover:bg-fill-hover">
      <Plus className="w-6 h-6" />
    </button>
  );

  // Tuiles avec visuel : une sur trois prend toute la largeur.
  let covered = 0;
  const span = (g: WorkGroup) => {
    if (!g.cover) return '';
    return covered++ % 3 === 0 ? 'col-span-2 row-span-2' : 'row-span-2';
  };

  return (
    <Page width="medium">
      <PageHeader title="Engagement" end={createButton} />

      <div className="mt-4 -mx-4 px-4 sm:mx-0 sm:px-0 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        <button type="button" onClick={() => setFilter(null)} aria-pressed={!filter} className="tab-pill shrink-0 h-10 px-4 rounded-full border border-field-border/45">
          Tous
        </button>
        {THEMES.map((t) => {
          const on = filter === t.id;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(on ? null : t.id)}
              aria-pressed={on}
              className="shrink-0 h-10 px-3.5 rounded-full border inline-flex items-center gap-2 text-[0.9375rem] font-semibold transition-colors"
              style={on ? { backgroundColor: t.color, borderColor: t.color, color: '#fff' } : { borderColor: `${t.color}66`, color: t.color }}
            >
              <Icon aria-hidden className="w-4 h-4" />
              {t.name}
              {inTheme(t.id) && <Check aria-label="membre" className="w-4 h-4" strokeWidth={2.5} />}
            </button>
          );
        })}
      </div>

      {current && themes && (
        <div className="mt-3 flex items-center gap-3">
          <span className="flex -space-x-2">
            {currentMembers.slice(0, 6).map((p) => (
              <Avatar key={p.uct} name={p.name} size="sm" className="ring-2 ring-surface" />
            ))}
          </span>
          <span className="text-sm text-muted">
            {currentMembers.length} membre{currentMembers.length > 1 ? 's' : ''}
          </span>
          <button
            type="button"
            disabled={busyTheme}
            onClick={() => void toggleTheme(current.id, !inTheme(current.id))}
            className={`ml-auto btn sm:h-10 ${inTheme(current.id) ? 'btn-quiet' : 'text-white'}`}
            style={inTheme(current.id) ? undefined : { backgroundColor: current.color }}
          >
            {inTheme(current.id) ? 'Quitter le thème' : 'Rejoindre le thème'}
          </button>
        </div>
      )}

      {themeError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {themeError}
        </p>
      )}

      <div className="mt-4">
        {error && !groups ? (
          <Failure text={error} onRetry={onRetry} />
        ) : !sorted ? (
          <GabianLoader className="py-16" />
        ) : sorted.length === 0 ? (
          <EmptyCard
            title="Aucun projet pour l’instant."
            action={
              <button type="button" onClick={() => onCreate(filter)} className="btn btn-primary">
                <Plus className="w-4 h-4" /> Lancer un projet
              </button>
            }
          />
        ) : (
          <ul className="grid grid-cols-2 sm:grid-cols-3 auto-rows-[8.5rem] sm:auto-rows-[10rem] grid-flow-dense gap-2.5">
            {sorted.map((g) => {
              const theme = themeOf(g.themeId);
              return (
                <li key={g.id} className={span(g)}>
                  <button
                    type="button"
                    onClick={() => onOpen(g)}
                    className="group relative block w-full h-full rounded-2xl overflow-hidden text-left shadow-sm focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <ProjectCover group={g} className="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.03]" />
                    <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                    {mine(g) && (
                      <span className="absolute top-2 right-2 inline-flex items-center justify-center w-7 h-7 rounded-full bg-ok text-white" aria-label="Membre">
                        <Check className="w-4 h-4" strokeWidth={3} />
                      </span>
                    )}
                    <span className="absolute inset-x-0 bottom-0 p-3">
                      <span className="block text-[0.8125rem] font-semibold text-white/85 truncate">{theme.name}</span>
                      <span className="block font-bold text-white leading-snug line-clamp-2">{g.name}</span>
                      <span className="mt-1 block text-[0.8125rem] text-white/85">
                        {g.members.length} membre{g.members.length > 1 ? 's' : ''}
                      </span>
                    </span>
                    <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ backgroundColor: theme.color }} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}
