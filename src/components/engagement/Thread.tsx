import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { Avatar } from '../Avatar';
import { projectThread, type Person, type ThreadMessage } from '../../services/communityApi';
import { message } from '../../lib/errors';
import { useChatSession } from '../../hooks/useChatSession';
import { groupInbox } from '../../hooks/useGroupInbox';
import { onMessageInGroup } from '../../lib/push';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Le fil d'un projet : tous le lisent, ses membres y écrivent. */
export function Thread({ groupId, me, member, admin }: { groupId: string; me: Person; member: boolean; admin: boolean }) {
  // Envoi pessimiste : le message n'apparaît qu'une fois enregistré, le brouillon reste en cas d'échec.
  const [chat, session] = useChatSession<{ id: string; title: string }, ThreadMessage[]>(projectThread(member), { delivery: 'pessimistic' });
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Lu par un membre : le serveur l'a marqué lu, la Messagerie et la pastille suivent.
    void session.open({ id: groupId, title: '' }).then((ok) => ok && member && groupInbox.markRead(groupId));
  }, [groupId, session, member]);

  // Le fil suit dès le message (sans notification quand Gabian est à l'écran), et reste lu.
  useEffect(
    () =>
      onMessageInGroup((id) => {
        if (id === groupId) void session.reload(true).then((ok) => ok && member && groupInbox.markRead(groupId));
      }),
    [groupId, session, member],
  );

  // Fil illisible : le formulaire reste, l'erreur dessous.
  const messages = chat.thread ?? (chat.error !== null ? [] : null);
  const busy = chat.locked;
  const error = chat.error !== null ? message(chat.error) : null;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (await session.send(draft)) {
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
                    onClick={() => void session.remove(m.id)}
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
