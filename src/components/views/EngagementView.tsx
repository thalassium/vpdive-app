import { useState } from 'react';
import { ArrowLeft, Check, ChevronRight, ImagePlus, Pencil, Plus, X } from 'lucide-react';
import { Page, PageHeader } from '../Page';
import { Fab } from '../Fab';
import { Avatar } from '../Avatar';
import { EmptyCard, Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import { ThemeCover } from '../engagement/ThemeCover';
import { EngagementFeed } from '../engagement/EngagementFeed';
import { communityApi, type ClubEvent, type Person, type ThemeInfo, type WorkGroup } from '../../services/communityApi';
import { message } from '../../lib/errors';
import { shrinkImage } from '../../lib/coverImage';
import { allThemes, THEMES, themeOf, type ThemeId } from '../../lib/themes';
import { isSessionLost } from '../../services/vpdive';

/** Membres d'un ensemble de projets, sans doublon. */
const peopleOf = (groups: WorkGroup[]): Person[] => [...new Map(groups.flatMap((g) => g.members).map((p) => [p.uct, p])).values()];
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Onglet Engagement : les thèmes du club en mosaïque, les prochains événements
 * et les discussions des projets du membre, puis les projets d'un
 * thème. On n'adhère pas à un thème : on en est dès qu'on fait partie d'un de
 * ses projets. Le visuel d'un thème se change par un super-admin.
 */
export function EngagementView({
  groups,
  themes,
  error,
  me,
  admin,
  clubChanges,
  superAdmin,
  onRetry,
  onOpen,
  onCreate,
  onThemes,
  onOpenEvent,
  onOpenChat,
}: {
  groups: WorkGroup[] | null;
  themes: ThemeInfo[] | null;
  error: string | null;
  me: Person;
  admin: boolean;
  /** Change quand un événement du club a changé ailleurs : la tuile Événements se relit. */
  clubChanges: number;
  superAdmin: boolean;
  onRetry: () => void;
  onOpen: (g: WorkGroup) => void;
  onCreate: (theme: ThemeId | null) => void;
  onThemes: (themes: ThemeInfo[]) => void;
  onOpenEvent: (e: ClubEvent) => void;
  /** Vers le groupe d'un projet dans la Messagerie. */
  onOpenChat: (groupId: string) => void;
}) {
  const [open, setOpen] = useState<ThemeId | null>(null);
  const [busy, setBusy] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  /** Super-admin : nom du thème ouvert en cours de modification. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const mine = (g: WorkGroup) => g.members.some((m) => m.uct === me.uct);
  const projectsOf = (id: ThemeId) => (groups ?? []).filter((g) => g.themeId === id);
  const coverOf = (id: ThemeId) => themes?.find((t) => t.id === id)?.cover ?? null;
  const unsorted = (groups ?? []).filter((g) => !THEMES.some((t) => t.id === g.themeId));

  const changeCover = async (id: ThemeId, file: File | undefined | null) => {
    if (file === undefined) return;
    setBusy(true);
    setCoverError(null);
    try {
      onThemes(await communityApi.setThemeCover(id, file ? await shrinkImage(file) : null));
    } catch (e) {
      if (!isSessionLost(e)) setCoverError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const rename = async (id: ThemeId) => {
    if (renaming === null) return;
    setBusy(true);
    setCoverError(null);
    try {
      onThemes(await communityApi.renameTheme(id, renaming));
      setRenaming(null);
    } catch (e) {
      if (!isSessionLost(e)) setCoverError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const projectList = (list: WorkGroup[]) => (
    <ul className="card divide-y divide-line overflow-hidden">
      {[...list]
        .sort((a, b) => Number(mine(b)) - Number(mine(a)))
        .map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => onOpen(g)} className="w-full text-left px-4 py-3.5 flex items-center gap-3 hover:bg-raised">
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-ink leading-snug">{g.name}</span>
                <span className="mt-1 flex items-center gap-2">
                  <span className="flex -space-x-2">
                    {g.members.slice(0, 4).map((p) => (
                      <Avatar key={p.uct} name={p.name} size="sm" className="ring-2 ring-surface" />
                    ))}
                  </span>
                  <span className="text-sm text-muted">{plural(g.members.length, 'membre')}</span>
                </span>
              </span>
              {mine(g) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft text-ok px-2.5 py-1 text-sm font-semibold">
                  <Check className="w-4 h-4" strokeWidth={2.5} /> Membre
                </span>
              )}
              <ChevronRight className="w-5 h-5 text-muted shrink-0" />
            </button>
          </li>
        ))}
    </ul>
  );

  // ── Un thème ouvert : son visuel, ses projets ──
  if (open) {
    const theme = themeOf(open);
    const list = projectsOf(open);
    const people = peopleOf(list);
    return (
      <Page width="medium">
        <div className="relative -mx-4 sm:mx-0 sm:mt-2 sm:rounded-2xl overflow-hidden">
          <ThemeCover theme={open} cover={coverOf(open)} className="relative h-48 sm:h-60" iconClass="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20" />
          <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-black/25" />
          <button
            type="button"
            onClick={() => {
              setOpen(null);
              setRenaming(null);
            }}
            aria-label="Tous les thèmes"
            className="absolute top-3 left-3 icon-btn bg-surface/90"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          {superAdmin && (
            <span className="absolute top-3 right-3 flex gap-2">
              {coverOf(open) && (
                <button type="button" disabled={busy} onClick={() => void changeCover(open, null)} aria-label="Retirer le visuel" title="Retirer le visuel" className="icon-btn bg-surface/90">
                  <X className="w-5 h-5" />
                </button>
              )}
              <label className={`icon-btn bg-surface/90 cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`} aria-label="Changer le visuel" title="Changer le visuel">
                <ImagePlus className="w-5 h-5" />
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => void changeCover(open, e.target.files?.[0])} />
              </label>
            </span>
          )}
          <div className="absolute inset-x-0 bottom-0 p-4">
            {renaming !== null ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void rename(open);
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={renaming}
                  onChange={(e) => setRenaming(e.target.value)}
                  maxLength={40}
                  autoFocus
                  aria-label="Nom du thème"
                  placeholder={THEMES.find((t) => t.id === open)?.name}
                  className="field flex-1 min-w-0 text-lg font-bold"
                />
                <button type="submit" disabled={busy} aria-label="Enregistrer le nom" className="icon-btn bg-surface/90">
                  <Check className="w-5 h-5" />
                </button>
                <button type="button" disabled={busy} onClick={() => setRenaming(null)} aria-label="Annuler" className="icon-btn bg-surface/90">
                  <X className="w-5 h-5" />
                </button>
              </form>
            ) : (
              <h1 className="flex items-center gap-2 text-2xl font-bold text-white leading-tight">
                {theme.name}
                {superAdmin && (
                  <button type="button" onClick={() => setRenaming(theme.name)} aria-label="Renommer le thème" title="Renommer le thème" className="icon-btn text-white hover:bg-white/15">
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
              </h1>
            )}
            <p className="mt-1 text-white/90">
              {plural(list.length, 'projet')} · {plural(people.length, 'membre')}
            </p>
          </div>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ backgroundColor: theme.color }} />
        </div>
        {coverError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {coverError}
          </p>
        )}
        <div className="mt-4 space-y-3">
          {list.length > 0 && projectList(list)}
          <button type="button" onClick={() => onCreate(open)} className={`btn btn-primary w-full sm:w-auto ${list.length > 0 ? 'max-sm:hidden' : ''}`}>
            <Plus className="w-4 h-4" /> Lancer un projet
          </button>
        </div>
        {list.length > 0 && (
          <Fab label="Lancer un projet" onClick={() => onCreate(open)}>
            <Plus className="w-6 h-6" />
          </Fab>
        )}
      </Page>
    );
  }

  // ── Les thèmes en mosaïque ──
  const createButton = (
    <button type="button" onClick={() => onCreate(null)} className="btn btn-primary">
      <Plus className="w-5 h-5" /> Nouveau projet
    </button>
  );
  return (
    <Page width="medium">
      <PageHeader title="Engagement" actions={createButton} />
      <div className="mt-4">
        {error && !groups ? (
          <Failure text={error} onRetry={onRetry} />
        ) : !groups ? (
          <GabianLoader className="py-16" />
        ) : (
          <>
            <ul className="grid grid-cols-2 sm:grid-cols-3 auto-rows-[6rem] sm:auto-rows-[7rem] gap-2">
              {allThemes().map((t, i) => {
                const list = projectsOf(t.id);
                // Patchwork : le premier thème en grand, le troisième en hauteur, le dernier en largeur sur téléphone.
                const span = i === 0 ? 'col-span-2 row-span-2' : i === 2 ? 'row-span-2' : i === THEMES.length - 1 ? 'col-span-2 sm:col-span-1' : '';
                return (
                  <li key={t.id} className={span}>
                    <button
                      type="button"
                      onClick={() => setOpen(t.id)}
                      className="group relative block w-full h-full rounded-2xl overflow-hidden text-left border border-line focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      <ThemeCover theme={t.id} cover={coverOf(t.id)} className="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.03]" iconClass={i === 0 ? undefined : 'left-3 top-3 w-6 h-6 sm:w-8 sm:h-8'} />
                      <span aria-hidden className={`absolute inset-0 bg-gradient-to-t ${coverOf(t.id) ? 'from-black/75 via-black/15' : 'from-scrim/60'} to-transparent`} />
                      {list.some(mine) && (
                        <span className="absolute top-2 right-2 inline-flex items-center justify-center w-7 h-7 rounded-full bg-ok text-on-fill" aria-label="J’y participe">
                          <Check className="w-4 h-4" strokeWidth={3} />
                        </span>
                      )}
                      <span className="absolute inset-x-0 bottom-0 p-3">
                        <span className={`block truncate font-bold text-white leading-snug ${i === 0 ? 'text-xl' : ''}`}>{t.name}</span>
                        <span className="mt-0.5 block truncate text-[0.8125rem] text-white/85">
                          {plural(list.length, 'projet')} · {plural(peopleOf(list).length, 'membre')}
                        </span>
                      </span>
                      <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ backgroundColor: t.color }} />
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-6">
              <EngagementFeed me={me} admin={admin} groups={groups} clubChanges={clubChanges} onOpenEvent={onOpenEvent} onOpenChat={onOpenChat} />
            </div>
            {unsorted.length > 0 && <div className="mt-6">{projectList(unsorted)}</div>}
            {groups.length === 0 && <EmptyCard className="mt-6" title="Aucun projet pour l’instant." />}
          </>
        )}
      </div>
      <Fab label="Nouveau projet" onClick={() => onCreate(null)}>
        <Plus className="w-6 h-6" />
      </Fab>
    </Page>
  );
}
