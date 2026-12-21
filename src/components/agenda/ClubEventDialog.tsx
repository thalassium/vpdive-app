import { useId, useState } from 'react';
import { CalendarDays, CalendarPlus, Check, Clock, MapPin, Pencil, Trash2, Users, X } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { Avatar } from '../Avatar';
import { useConfirm } from '../../hooks/useConfirm';
import { communityApi, type ClubEvent, type ExternalEvent, type Person, type WorkGroup } from '../../services/communityApi';
import { formatRange, googleCalendarUrl } from '../../lib/calendarLinks';
import { message } from '../../lib/errors';

const when = (e: { start: string; end: string; allDay: boolean }) =>
  formatRange(e.allDay ? `${e.start}T00:00:00` : e.start, e.allDay ? `${e.end}T00:00:00` : e.end, e.allDay);

function Line({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-3 text-ink">
      <span className="mt-0.5 text-muted shrink-0">{icon}</span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Un événement lu dans un agenda importé : lecture seule. */
export function ExternalEventDialog({ event, onClose }: { event: ExternalEvent; onClose: () => void }) {
  const titleId = useId();
  return (
    <Dialog label="evenement-importe" onClose={onClose} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader titleId={titleId} icon={<CalendarDays className="w-6 h-6 text-brand shrink-0" />} title={event.title} onClose={onClose} />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-3">
        <Line icon={<Clock className="w-5 h-5" />}>
          <span className="first-letter:uppercase inline-block">{when(event)}</span>
        </Line>
        {event.location && <Line icon={<MapPin className="w-5 h-5" />}>{event.location}</Line>}
        <Line icon={<span aria-hidden className="block w-3 h-3 m-1 rounded-full" style={{ backgroundColor: event.color }} />}>{event.feedName}</Line>
        {event.description && <p className="pt-2 whitespace-pre-line text-ink leading-relaxed">{event.description}</p>}
      </div>
    </Dialog>
  );
}

/**
 * Un événement du club : détails, participants, « Je participe ». Son auteur le
 * modifie tant qu'il n'est pas validé ; un admin le valide, le refuse, le
 * modifie ou le supprime.
 */
export function ClubEventDialog({
  event,
  me,
  admin,
  groups,
  onClose,
  onEdit,
  onChanged,
}: {
  event: ClubEvent;
  me: Person;
  admin: boolean;
  groups: WorkGroup[];
  onClose: () => void;
  onEdit: () => void;
  /** Après une modification : l'agenda est relu. */
  onChanged: () => void;
}) {
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState('');
  const group = event.groupId ? groups.find((g) => g.id === event.groupId) : undefined;
  const mine = event.by.uct === me.uct;
  const joined = event.participants.some((p) => p.uct === me.uct);
  const canEdit = admin || (mine && event.status !== 'approved');

  const run = async (body: Parameters<typeof communityApi.event>[0], close = false) => {
    setBusy(true);
    setError(null);
    try {
      await communityApi.event(body);
      onChanged();
      if (close) onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (await confirm({ title: 'Supprimer cet événement ?', confirmLabel: 'Supprimer', danger: true })) await run({ op: 'delete', id: event.id }, true);
  };

  return (
    <Dialog label="evenement-club" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader
        titleId={titleId}
        icon={<CalendarDays className="w-6 h-6 text-brand shrink-0" />}
        title={event.title}
        onClose={onClose}
        closeDisabled={busy}
        actions={
          canEdit && (
            <button type="button" onClick={onEdit} disabled={busy} aria-label="Modifier" title="Modifier" className="icon-btn">
              <Pencil className="w-5 h-5" />
            </button>
          )
        }
      />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-3">
        {event.status === 'pending' && <p className="inline-flex rounded-full bg-warn-soft text-warn px-3 py-1 text-sm font-semibold">À valider par un admin</p>}
        {event.status === 'refused' && (
          <p className="rounded-xl bg-danger-soft text-danger px-3 py-2 text-sm">
            <strong className="font-semibold">Refusé{event.reviewedBy ? ` par ${event.reviewedBy}` : ''}</strong>
            {event.reviewNote ? ` : ${event.reviewNote}` : ''}
          </p>
        )}
        <Line icon={<Clock className="w-5 h-5" />}>
          <span className="first-letter:uppercase inline-block">{when(event)}</span>
        </Line>
        {event.location && <Line icon={<MapPin className="w-5 h-5" />}>{event.location}</Line>}
        {group && <Line icon={<Users className="w-5 h-5" />}>{group.name}</Line>}
        {event.description && <p className="pt-2 whitespace-pre-line text-ink leading-relaxed">{event.description}</p>}
        <p className="text-sm text-muted pt-1">Proposé par {event.by.name}</p>

        {event.status === 'approved' && (
          <section className="pt-3">
            <h3 className="label mb-2">
              {event.participants.length} participant{event.participants.length > 1 ? 's' : ''}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {event.participants.map((p) => (
                <li key={p.uct} className="inline-flex items-center gap-2 rounded-full bg-raised pl-1 pr-3 py-1 text-sm text-ink">
                  <Avatar name={p.name} size="sm" />
                  {p.name}
                </li>
              ))}
            </ul>
          </section>
        )}

        {refusing && (
          <div className="pt-2">
            <label htmlFor={`${titleId}-note`} className="block text-sm font-semibold text-ink mb-1.5">
              Motif du refus
            </label>
            <textarea id={`${titleId}-note`} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="field w-full h-auto py-2.5" autoFocus />
          </div>
        )}

        {error && (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        )}
      </div>

      <footer className="shrink-0 border-t border-line px-5 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex flex-wrap items-center gap-2 justify-end">
        {(admin || mine) && (
          <button type="button" onClick={() => void remove()} disabled={busy} aria-label="Supprimer" title="Supprimer" className="icon-btn text-danger mr-auto">
            <Trash2 className="w-5 h-5" />
          </button>
        )}
        {admin && event.status === 'pending' ? (
          refusing ? (
            <>
              <button type="button" onClick={() => setRefusing(false)} disabled={busy} className="btn btn-quiet">
                Annuler
              </button>
              <button type="button" onClick={() => void run({ op: 'review', id: event.id, approve: false, note }, true)} disabled={busy} className="btn bg-danger text-on-fill hover:brightness-95">
                Refuser
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setRefusing(true)} disabled={busy} className="btn btn-quiet">
                <X className="w-4 h-4" /> Refuser
              </button>
              <button type="button" onClick={() => void run({ op: 'review', id: event.id, approve: true })} disabled={busy} className="btn btn-primary">
                <Check className="w-4 h-4" /> Valider
              </button>
            </>
          )
        ) : (
          event.status === 'approved' && (
            <>
              <a
                href={googleCalendarUrl(event.title, event.allDay ? `${event.start}T00:00:00` : event.start, event.allDay ? `${event.end}T00:00:00` : event.end, event.location, event.allDay)}
                target="_blank"
                rel="noreferrer"
                aria-label="Ajouter à Google Agenda"
                title="Ajouter à Google Agenda"
                className="icon-btn-ring"
              >
                <CalendarPlus className="w-5 h-5" />
              </a>
              <button
                type="button"
                onClick={() => void run({ op: joined ? 'leave' : 'join', id: event.id })}
                disabled={busy}
                aria-pressed={joined}
                className={`btn ${joined ? 'btn-quiet' : 'btn-primary'}`}
              >
                {joined ? 'Je ne participe plus' : 'Je participe'}
              </button>
            </>
          )
        )}
      </footer>
      {confirmDialog}
    </Dialog>
  );
}
