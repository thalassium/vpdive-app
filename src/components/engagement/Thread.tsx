import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { Avatar } from '../Avatar';
import { communityApi, type Person, type ThreadMessage } from '../../services/communityApi';
import { message } from '../../lib/errors';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Le fil d'un projet : tous le lisent, ses membres y écrivent. */
export function Thread({ groupId, me, member, admin, onSessionLost }: { groupId: string; me: Person; member: boolean; admin: boolean; onSessionLost: (e: unknown) => boolean }) {
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    communityApi.thread(groupId).then(
      (m) => live && setMessages(m),
      (e) => {
        if (!live || onSessionLost(e)) return;
        setMessages([]);
        setError(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [groupId, onSessionLost]);

  const act = async (run: () => Promise<ThreadMessage[]>) => {
    setBusy(true);
    setError(null);
    try {
      setMessages(await run());
      return true;
    } catch (e) {
      if (!onSessionLost(e)) setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (await act(() => communityApi.post(groupId, draft))) {
      setDraft('');
      requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest' }));
    }
  };

  return (
    <section>
      <h3 className="label mb-2">Discussion</h3>
      {messages === null ? (
        <p className="text-sm text-muted">Chargement…</p>
      ) : messages.length > 0 ? (
        <ul className="space-y-3 mb-3">
          {messages.map((m) => {
            const mine = m.by.uct === me.uct;
            return (
              <li key={m.id} className="flex items-start gap-2.5">
                <Avatar name={m.by.name} size="sm" className="mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm">
                    <span className="font-semibold text-ink">{m.by.name}</span> <span className="text-muted">{when(m.at)}</span>
                  </p>
                  <p className="whitespace-pre-line text-ink leading-relaxed break-words">{m.text}</p>
                </div>
                {(mine || admin) && (
                  <button
                    type="button"
                    onClick={() => void act(() => communityApi.unpost(groupId, m.id))}
                    disabled={busy}
                    aria-label="Supprimer le message"
                    className="text-muted hover:text-danger p-1 -m-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div ref={end} />
      {member && (
        <form onSubmit={send} className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={1}
            maxLength={2000}
            aria-label="Message"
            placeholder="Message"
            className="field flex-1 h-auto min-h-11 py-2.5 leading-relaxed resize-none field-sizing-content max-h-40"
          />
          <button type="submit" disabled={busy || !draft.trim()} aria-label="Envoyer" className="icon-btn-ring w-11 h-11 bg-fill text-on-fill border-fill hover:bg-fill-hover disabled:opacity-50">
            <Send className="w-5 h-5" />
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
