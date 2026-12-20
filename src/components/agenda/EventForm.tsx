import { useId, useState, type FormEvent } from 'react';
import { CalendarPlus } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { communityApi, type ClubEvent, type EventInput, type WorkGroup } from '../../services/communityApi';
import { ymd } from '../../lib/dates';
import { message } from '../../lib/errors';

const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Valeurs de départ : l'événement modifié, ou un nouveau le jour donné de 9 h à 12 h. */
function initial(event: ClubEvent | null, day: string | null, groupId: string | null) {
  if (!event) {
    // Une action d'un projet : journée entière par défaut, l'heure est facultative.
    return { title: '', allDay: !!groupId, date: day ?? ymd(new Date()), endDate: day ?? ymd(new Date()), from: '09:00', to: '12:00', location: '', description: '', groupId };
  }
  const s = new Date(event.allDay ? `${event.start}T00:00:00` : event.start);
  const e = new Date(event.allDay ? `${event.end}T00:00:00` : event.end);
  return {
    title: event.title,
    allDay: event.allDay,
    date: ymd(s),
    endDate: ymd(e),
    from: event.allDay ? '09:00' : hm(s),
    to: event.allDay ? '12:00' : hm(e),
    location: event.location,
    description: event.description,
    groupId: event.groupId,
  };
}

/**
 * Proposer un événement (ou modifier le sien). Celui d'un membre attend la
 * validation d'un admin ; celui d'un admin est publié tout de suite.
 */
export function EventForm({
  event,
  day,
  groupId = null,
  groups,
  admin,
  onClose,
  onSaved,
}: {
  event: ClubEvent | null;
  day?: string | null;
  groupId?: string | null;
  /** Groupes qu'on peut choisir comme organisateur. */
  groups: WorkGroup[];
  admin: boolean;
  onClose: () => void;
  onSaved: (event: ClubEvent | null) => void;
}) {
  const titleId = useId();
  const [f, setF] = useState(() => initial(event, day ?? null, groupId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Action d'un projet : titre, date, description ; le projet est déjà choisi. */
  const action = !!(event ? event.groupId : groupId);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((cur) => ({ ...cur, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let input: EventInput;
    if (f.allDay) {
      input = { title: f.title, allDay: true, start: f.date, end: f.endDate < f.date ? f.date : f.endDate, location: f.location, description: f.description, groupId: f.groupId };
    } else {
      const start = new Date(`${f.date}T${f.from}`);
      const end = new Date(`${f.date}T${f.to}`);
      if (!(end > start)) {
        setError('L’heure de fin doit suivre l’heure de début.');
        return;
      }
      input = { title: f.title, allDay: false, start: start.toISOString(), end: end.toISOString(), location: f.location, description: f.description, groupId: f.groupId };
    }
    setBusy(true);
    setError(null);
    try {
      const r = event ? await communityApi.event({ op: 'edit', id: event.id, event: input }) : await communityApi.event({ op: 'propose', event: input });
      onSaved(r.event);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  const label = 'block text-sm font-semibold text-ink mb-1.5';
  return (
    <Dialog label="evenement-form" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]" layer="z-[60]">
      <DialogHeader
        titleId={titleId}
        icon={<CalendarPlus className="w-6 h-6 text-brand shrink-0" />}
        title={event ? (action ? 'Modifier l’action' : 'Modifier l’événement') : action ? 'Proposer une action' : 'Proposer un événement'}
        onClose={onClose}
        closeDisabled={busy}
      />
      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-4">
        <div>
          <label htmlFor={`${titleId}-t`} className={label}>
            Titre
          </label>
          <input id={`${titleId}-t`} required maxLength={120} value={f.title} onChange={(e) => set('title', e.target.value)} className="field w-full" autoFocus />
        </div>

        <label className="flex items-center gap-3 text-ink">
          <input type="checkbox" checked={f.allDay} onChange={(e) => set('allDay', e.target.checked)} className="w-5 h-5 accent-[var(--brand)]" />
          {action ? 'Sans horaire' : 'Journée entière'}
        </label>

        {f.allDay ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${titleId}-d`} className={label}>
                Du
              </label>
              <input id={`${titleId}-d`} type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} className="field w-full" />
            </div>
            <div>
              <label htmlFor={`${titleId}-e`} className={label}>
                Au
              </label>
              <input id={`${titleId}-e`} type="date" required min={f.date} value={f.endDate < f.date ? f.date : f.endDate} onChange={(e) => set('endDate', e.target.value)} className="field w-full" />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-[1.4fr_1fr_1fr] gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor={`${titleId}-d`} className={label}>
                Date
              </label>
              <input id={`${titleId}-d`} type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} className="field w-full px-2.5" />
            </div>
            <div>
              <label htmlFor={`${titleId}-f`} className={label}>
                De
              </label>
              <input id={`${titleId}-f`} type="time" required value={f.from} onChange={(e) => set('from', e.target.value)} className="field w-full px-2.5" />
            </div>
            <div>
              <label htmlFor={`${titleId}-to`} className={label}>
                À
              </label>
              <input id={`${titleId}-to`} type="time" required value={f.to} onChange={(e) => set('to', e.target.value)} className="field w-full px-2.5" />
            </div>
          </div>
        )}

        {!action && (
          <div>
            <label htmlFor={`${titleId}-l`} className={label}>
              Lieu
            </label>
            <input id={`${titleId}-l`} maxLength={200} value={f.location} onChange={(e) => set('location', e.target.value)} className="field w-full" />
          </div>
        )}

        {!action && groups.length > 0 && (
          <div>
            <label htmlFor={`${titleId}-g`} className={label}>
              Projet
            </label>
            <select id={`${titleId}-g`} value={f.groupId ?? ''} onChange={(e) => set('groupId', e.target.value || null)} className="field w-full">
              <option value="">Aucun</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor={`${titleId}-x`} className={label}>
            Description
          </label>
          <textarea id={`${titleId}-x`} rows={5} maxLength={2000} value={f.description} onChange={(e) => set('description', e.target.value)} className="field w-full h-auto py-2.5 leading-relaxed" />
        </div>

        {error && (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-1 pb-[env(safe-area-inset-bottom)]">
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-quiet">
            Annuler
          </button>
          <button type="submit" disabled={busy} className="btn btn-primary">
            {event ? 'Enregistrer' : admin ? 'Publier' : 'Proposer'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
