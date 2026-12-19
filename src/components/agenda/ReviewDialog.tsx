import { useId } from 'react';
import { ChevronRight, ClipboardCheck } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { formatRange } from '../../lib/calendarLinks';
import type { ClubEvent } from '../../services/communityApi';

/** Admins : les événements proposés qui attendent une validation ; un tap ouvre la fiche. */
export function ReviewDialog({ events, onOpen, onClose }: { events: ClubEvent[]; onOpen: (e: ClubEvent) => void; onClose: () => void }) {
  const titleId = useId();
  return (
    <Dialog label="a-valider" onClose={onClose} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader titleId={titleId} icon={<ClipboardCheck className="w-6 h-6 text-brand shrink-0" />} title="À valider" onClose={onClose} />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
        {events.length === 0 ? (
          <p className="py-8 text-center text-muted">Tout est validé.</p>
        ) : (
          <ul className="card divide-y divide-line overflow-hidden">
            {events.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onOpen(e)} className="w-full text-left px-4 py-3.5 flex items-center gap-3 hover:bg-raised">
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-ink truncate">{e.title}</span>
                    <span className="block text-sm text-muted first-letter:uppercase">
                      {formatRange(e.allDay ? `${e.start}T00:00:00` : e.start, e.allDay ? `${e.end}T00:00:00` : e.end, e.allDay)}
                    </span>
                    <span className="block text-sm text-muted">{e.by.name}</span>
                  </span>
                  <ChevronRight className="w-5 h-5 text-muted shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
