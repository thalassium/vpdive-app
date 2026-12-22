import { useEffect, useId, useState } from 'react';
import { CalendarPlus, ChevronRight, Pencil, Trash2, UserPlus, X } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { Avatar } from '../Avatar';
import { ThemeCover } from './ThemeCover';
import { ThreadPreview } from './ThreadPreview';
import { MemberSearch } from '../dp/MemberSearch';
import { themeOf, themeTint } from '../../lib/themes';
import { useConfirm } from '../../hooks/useConfirm';
import { communityApi, type ClubEvent, type Person, type WorkGroup } from '../../services/communityApi';
import { formatRange } from '../../lib/calendarLinks';
import { ymd } from '../../lib/dates';
import { message } from '../../lib/errors';
import { isSessionLost } from '../../services/vpdive';

/**
 * Un projet : visuel, description, actions à venir, membres, aperçu de sa discussion.
 * Rejoindre et quitter ; son créateur et les admins le modifient et le suppriment,
 * un membre en ajoute un autre, un admin retire un membre.
 */
export function GroupDialog({
  group,
  themeCover,
  me,
  admin,
  onClose,
  onGroups,
  onEdit,
  onPropose,
  onOpenEvent,
  onDiscuss,
}: {
  group: WorkGroup;
  /** Version du visuel du thème du projet. */
  themeCover: string | null;
  me: Person;
  admin: boolean;
  onClose: () => void;
  /** Groupes relus après un changement. */
  onGroups: (groups: WorkGroup[]) => void;
  onEdit: () => void;
  onPropose: () => void;
  onOpenEvent: (e: ClubEvent) => void;
  /** Vers le groupe du projet dans la Messagerie (membres du projet). */
  onDiscuss: () => void;
}) {
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [events, setEvents] = useState<ClubEvent[] | null>(null);
  const member = group.members.some((m) => m.uct === me.uct);
  const manager = admin || (!!group.byUct && group.byUct === me.uct);
  const theme = themeOf(group.themeId);

  useEffect(() => {
    let live = true;
    const from = new Date();
    const to = new Date(from.getFullYear(), from.getMonth() + 6, from.getDate());
    communityApi.events(ymd(from), ymd(to)).then(
      // Les actions validées, celles que j'ai proposées (en attente ou refusées), et pour un admin celles à valider.
      (r) => live && setEvents(r.events.filter((e) => e.groupId === group.id)),
      (e) => {
        if (!live || isSessionLost(e)) return;
        setEvents([]);
        setError(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [group.id, me.uct, admin]);

  const run = async (body: Parameters<typeof communityApi.group>[0], close = false) => {
    setBusy(true);
    setError(null);
    try {
      onGroups(await communityApi.group(body));
      if (close) onClose();
    } catch (e) {
      if (!isSessionLost(e)) setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (await confirm({ title: `Supprimer le projet « ${group.name} » ?`, message: 'Ses actions restent dans l’agenda.', confirmLabel: 'Supprimer', danger: true })) {
      await run({ op: 'delete', id: group.id }, true);
    }
  };

  return (
    <Dialog label="projet" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader
        titleId={titleId}
        title={group.name}
        onClose={onClose}
        closeDisabled={busy}
        actions={
          manager && (
            <button type="button" onClick={onEdit} disabled={busy} aria-label="Modifier le projet" title="Modifier le projet" className="icon-btn">
              <Pencil className="w-5 h-5" />
            </button>
          )
        }
      />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
        <div className="-mx-5 sm:-mx-6 -mt-5">
          {group.themeId && <ThemeCover theme={group.themeId} cover={themeCover} className="relative h-28 sm:h-36" iconClass="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-14 h-14" />}
          <div className="h-1" style={{ backgroundColor: theme.color }} />
        </div>
        <p className="inline-flex items-center gap-2 h-8 px-3 rounded-full text-sm font-semibold" style={{ color: theme.color, backgroundColor: themeTint(theme.color) }}>
          <theme.icon aria-hidden className="w-4 h-4" /> {theme.name}
        </p>
        {group.description && <p className="whitespace-pre-line text-ink leading-relaxed">{group.description}</p>}

        <div className="flex flex-wrap gap-2">
          {(member || admin) && (
            <button type="button" onClick={onPropose} className="btn btn-primary">
              <CalendarPlus className="w-4 h-4" /> Proposer une action
            </button>
          )}
        </div>

        <section>
          <h3 className="label mb-2">Actions</h3>
          {events === null ? (
            <p className="text-sm text-muted">Chargement…</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-muted">Aucune pour l’instant.</p>
          ) : (
            <ul className="card divide-y divide-line overflow-hidden">
              {events.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => onOpenEvent(e)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-raised">
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-ink truncate">{e.title}</span>
                        {e.status === 'pending' && <span className="shrink-0 rounded-full bg-warn-soft text-warn px-2 py-0.5 text-xs font-semibold">{admin ? 'À valider' : 'En attente'}</span>}
                        {e.status === 'refused' && <span className="shrink-0 rounded-full bg-danger-soft text-danger px-2 py-0.5 text-xs font-semibold">Refusée</span>}
                      </span>
                      <span className="block text-sm text-muted first-letter:uppercase">
                        {formatRange(e.allDay ? `${e.start}T00:00:00` : e.start, e.allDay ? `${e.end}T00:00:00` : e.end, e.allDay)}
                      </span>
                    </span>
                    <ChevronRight className="w-5 h-5 text-muted shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="label">
              {group.members.length} membre{group.members.length > 1 ? 's' : ''}
            </h3>
            {(member || admin) && !adding && (
              <button type="button" onClick={() => setAdding(true)} className="btn btn-quiet h-8 px-3 text-sm">
                <UserPlus className="w-4 h-4" /> Ajouter
              </button>
            )}
          </div>
          <ul className="flex flex-wrap gap-2">
            {group.members.map((p) => (
              <li key={p.uct} className="inline-flex items-center gap-2 rounded-full bg-raised pl-1 pr-3 py-1 text-sm text-ink">
                <Avatar name={p.name} size="sm" />
                {p.name}
                {admin && p.uct !== me.uct && (
                  <button
                    type="button"
                    onClick={() => void run({ op: 'remove', id: group.id, uct: p.uct })}
                    disabled={busy}
                    aria-label={`Retirer ${p.name} du projet`}
                    className="-mr-1 text-muted hover:text-danger relative max-sm:before:absolute max-sm:before:-inset-2"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {adding && (
            <div className="mt-3 space-y-2">
              <MemberSearch
                excludedLabel="déjà dans le projet"
                exclude={group.members.map((p) => p.uct)}
                onPick={(m) => {
                  setAdding(false);
                  void run({ op: 'add', id: group.id, member: { uct: m.id, name: m.name } });
                }}
              />
              <button type="button" onClick={() => setAdding(false)} className="btn btn-quiet text-sm">
                Annuler
              </button>
            </div>
          )}
        </section>

        <ThreadPreview groupId={group.id} onOpen={member ? onDiscuss : undefined} />

        {error && (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        )}
      </div>

      <footer className="shrink-0 border-t border-line px-5 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex items-center gap-2 justify-end">
        {manager && (
          <button type="button" onClick={() => void remove()} disabled={busy} aria-label="Supprimer le projet" title="Supprimer le projet" className="icon-btn text-danger mr-auto">
            <Trash2 className="w-5 h-5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => void run({ op: member ? 'leave' : 'join', id: group.id })}
          disabled={busy}
          aria-pressed={member}
          className={`btn ${member ? 'btn-quiet' : 'btn-primary'}`}
        >
          {member ? 'Quitter le projet' : 'Rejoindre le projet'}
        </button>
      </footer>
      {confirmDialog}
    </Dialog>
  );
}
