import { useEffect, useState, useSyncExternalStore } from 'react';
import { createChatSession, type ChatPort, type ChatSessionOptions } from '../lib/chatSession';

/**
 * Une conversation (lib/chatSession) pour la durée de l'écran. Le mode d'envoi
 * est pris au montage ; le port et les rappels suivent le dernier rendu.
 */
export function useChatSession<S extends { id: string; title: string }, T>(port: ChatPort<T>, opts: ChatSessionOptions<T>) {
  const [{ session, follow }] = useState(() => {
    let live = { port, opts };
    const session = createChatSession<S, T>(
      {
        read: (id) => live.port.read(id),
        send: (id, text) => live.port.send(id, text),
        remove: port.remove && ((id, messageId) => live.port.remove!(id, messageId)),
        isDraft: (id) => !!live.port.isDraft?.(id),
      },
      {
        delivery: opts.delivery,
        lost: (e) => live.opts.lost(e),
        onThread: (id, t) => live.opts.onThread?.(id, t),
        onSent: (id) => live.opts.onSent?.(id),
      },
    );
    return { session, follow: (next: typeof live) => void (live = next) };
  });
  useEffect(() => follow({ port, opts }));
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return [state, session] as const;
}
