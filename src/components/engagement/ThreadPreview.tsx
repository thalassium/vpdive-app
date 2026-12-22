import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Avatar } from '../Avatar';
import { communityApi, type ThreadMessage } from '../../services/communityApi';
import { message } from '../../lib/errors';
import { isSessionLost } from '../../services/vpdive';

const PREVIEW_MESSAGES = 2;
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Aperçu du fil d'un projet : ses derniers messages, abrégés, sans le marquer lu.
 * La discussion se tient dans la Messagerie, où `onOpen` mène (membres du projet).
 */
export function ThreadPreview({ groupId, onOpen }: { groupId: string; onOpen?: () => void }) {
  const [last, setLast] = useState<ThreadMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    // shortcut: lit tout le fil (200 messages au plus) pour en montrer deux, à borner côté serveur si la fiche devient lente.
    communityApi.thread(groupId).then(
      (list) => live && setLast(list.slice(-PREVIEW_MESSAGES)),
      (e) => live && !isSessionLost(e) && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [groupId]);

  // Rien à montrer à qui ne peut pas y écrire : pas de section vide.
  if (!error && (!last || (!last.length && !onOpen))) return null;

  const body = error ? (
    <span role="alert" className="block flex-1 text-sm text-danger">
      {error}
    </span>
  ) : last?.length ? (
    <span className="block flex-1 min-w-0 space-y-2">
      {last.map((m) => (
        <span key={m.id} className="flex items-start gap-2.5">
          <Avatar name={m.by.name} size="sm" className="mt-0.5" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm">
              <span className="font-semibold text-ink">{m.by.name}</span> <span className="text-muted">{when(m.at)}</span>
            </span>
            <span className="block text-ink truncate">{m.text}</span>
          </span>
        </span>
      ))}
    </span>
  ) : (
    <span className="block flex-1 text-sm text-muted">Aucun message pour l’instant.</span>
  );

  return (
    <section>
      <h3 className="label mb-2">Discussion</h3>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="w-[calc(100%+1rem)] -mx-2 px-2 py-1.5 rounded-xl text-left flex items-center gap-2 hover:bg-raised">
          {body}
          <span className="sr-only">Ouvrir dans la Messagerie</span>
          <ChevronRight aria-hidden className="w-5 h-5 text-muted shrink-0" />
        </button>
      ) : (
        body
      )}
    </section>
  );
}
