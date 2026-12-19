import { useEffect, useId, useState } from 'react';
import { CalendarPlus, ChevronRight, MessageCircle, Pencil, Trash2, Users, X } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { Avatar } from '../Avatar';
import { useConfirm } from '../../hooks/useConfirm';
import { communityApi, type ClubEvent, type Person, type WorkGroup } from '../../services/communityApi';
import { formatRange } from '../../lib/calendarLinks';
import { ymd } from '../../lib/dates';
import { message } from '../../lib/errors';

/**
 * Un groupe de travail : description, membres, prochains événements, discussion
 * (section VPDive). Rejoindre et quitter ; pour un admin, modifier, retirer un
 * membre, supprimer.
 */
export function GroupDialog({
  group,
  me,
  admin,
  onClose,
  onGroups,
  onEdit,
  onDiscuss,
  onPropose,
  onOpenEvent,
  onSessionLost,
}: {
  group: WorkGroup;
  me: Person;
  admin: boolean;
  onClose: () => void;
  /** Groupes relus après un changement. */
  onGroups: (groups: WorkGroup[]) => void;
  onEdit: () => void;
  onDiscuss: (section: { token: string; name: string }) => void;
  onPropose: () => void;
  onOpenEvent: (e: ClubEvent) => void;
  onSessionLost: (e: unknown) => boolean;
}) {
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<ClubEvent[] | null>(null);
  const member = group.members.some((m) => m.uct === me.uct);

  useEffect(() => {
    let live = true;
    const from = new Date();
    const to = new Date(from.getFullYear(), from.getMonth() + 6, from.getDate());
    communityApi.events(ymd(from), ymd(to)).then(
      (r) => live && setEvents(r.events.filter((e) => e.groupId === group.id && e.status === 'approved')),
      (e) => live && !onSessionLost(e) && setEvents([]),
    );
    return () => {
      live = false;
    };
  }, [group.id, onSessionLost]);

  const run = async (body: Parameters<typeof communityApi.group>[0], close = false) => {
    setBusy(true);
    setError(null);
    try {
      onGroups(await communityApi.group(body));
      if (close) onClose();
    } catch (e) {
      if (!onSessionLost(e)) setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (await confirm({ title: `Supprimer le groupe « ${group.name} » ?`, message: 'Ses événements restent dans l’agenda.', confirmLabel: 'Supprimer', danger: true })) {
      await run({ op: 'delete', id: group.id }, true);
    }
  };

  return (
    <Dialog label="groupe" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader
        titleId={titleId}
        icon={<Users className="w-6 h-6 text-brand shrink-0" />}
        title={group.name}
        onClose={onClose}
        closeDisabled={busy}
        actions={
          admin && (
            <button type="button" onClick={onEdit} disabled={busy} aria-label="Modifier le groupe" title="Modifier le groupe" className="icon-btn">
              <Pencil className="w-5 h-5" />
            </button>
          )
        }
      />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
        {group.description && <p className="whitespace-pre-line text-ink leading-relaxed">{group.description}</p>}

        <div className="flex flex-wrap gap-2">
          {group.section && (
            <button type="button" onClick={() => group.section && onDiscuss(group.section)} className="btn btn-quiet">
              <MessageCircle className="w-4 h-4" /> Discussion
            </button>
          )}
          <button type="button" onClick={onPropose} className="btn btn-quiet">
            <CalendarPlus className="w-4 h-4" /> Proposer un événement
          </button>
        </div>

        <section>
          <h3 className="label mb-2">Prochains événements</h3>
          {events === null ? (
            <p className="text-sm text-muted">Chargement…</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-muted">Aucun pour l’instant.</p>
          ) : (
            <ul className="card divide-y divide-line overflow-hidden">
              {events.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => onOpenEvent(e)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-raised">
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold text-ink truncate">{e.title}</span>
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
          <h3 className="label mb-2">
            {group.members.length} membre{group.members.length > 1 ? 's' : ''}
          </h3>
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
                    aria-label={`Retirer ${p.name} du groupe`}
                    className="-mr-1 text-muted hover:text-danger relative max-sm:before:absolute max-sm:before:-inset-2"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        {error && (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        )}
      </div>

      <footer className="shrink-0 border-t border-line px-5 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex items-center gap-2 justify-end">
        {admin && (
          <button type="button" onClick={() => void remove()} disabled={busy} aria-label="Supprimer le groupe" title="Supprimer le groupe" className="icon-btn text-danger mr-auto">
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
          {member ? 'Quitter le groupe' : 'Rejoindre le groupe'}
        </button>
      </footer>
      {confirmDialog}
    </Dialog>
  );
}
