import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { communityApi, type ClubEvent, type Person } from '../../services/communityApi';
import { messaging, type ChatSummary, type ChatThread } from '../../services/messaging';
import { formatRange } from '../../lib/calendarLinks';
import { ymd } from '../../lib/dates';
import { message } from '../../lib/errors';

const EVENTS_SHOWN = 4;
const CHATS_SHOWN = 3;
/** Conversations de groupe relues au plus : un appel VPDive chacune (le pare-feu n'aime pas les rafales). */
const SECTIONS_READ = 8;

/**
 * Les deux tuiles de l'onglet Engagement : les prochains événements proposés
 * dans l'appli (avec leur statut), et les dernières conversations de groupe
 * VPDive du membre, chacune ouverte dans la Messagerie.
 */
export function EngagementFeed({
  me,
  admin,
  onOpenEvent,
  onOpenChat,
  onSessionLost,
}: {
  me: Person;
  admin: boolean;
  onOpenEvent: (e: ClubEvent) => void;
  onOpenChat: (c: ChatSummary) => void;
  onSessionLost: (e: unknown) => boolean;
}) {
  const [events, setEvents] = useState<ClubEvent[] | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatThread[] | null>(null);
  const [chatsError, setChatsError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const from = new Date();
    const today = ymd(from);
    communityApi.events(today, ymd(new Date(from.getFullYear(), from.getMonth() + 6, from.getDate()))).then(
      // Le serveur ne rend déjà que ce que l'appelant peut voir ; un admin reçoit aussi les anciennes demandes en attente.
      (r) => live && setEvents(r.events.filter((e) => e.end.slice(0, 10) >= today).slice(0, EVENTS_SHOWN)),
      (e) => live && !onSessionLost(e) && setEventsError(message(e)),
    );
    const who = { uct: me.uct, name: me.name, picture: '' };
    messaging
      .sections()
      .then((list) => Promise.all(list.slice(0, SECTIONS_READ).map((s) => {
            const id = messaging.group(s.token, s.name, who).id;
            return messaging.chat(id, who).then((t) => ({ ...t, id, title: t.title || s.name }));
          })))
      .then(
        (threads) => live && setChats(threads.filter((t) => t.last).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, CHATS_SHOWN)),
        (e) => live && !onSessionLost(e) && setChatsError(message(e)),
      );
    return () => {
      live = false;
    };
  }, [me.uct, me.name, onSessionLost]);

  const authorOf = (t: ChatThread) => (t.last!.from === me.uct ? 'Vous' : (t.members.find((m) => m.uct === t.last!.from)?.name.split(' ')[0] ?? ''));

  return (
    <div className="grid sm:grid-cols-2 gap-3">
      <section>
        <h2 className="label mb-2">Événements</h2>
        <Tile list={events} error={eventsError} empty="Aucun événement à venir.">
          {events?.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => onOpenEvent(e)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-raised">
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-ink truncate">{e.title}</span>
                    {e.status === 'pending' && <span className="shrink-0 rounded-full bg-warn-soft text-warn px-2 py-0.5 text-xs font-semibold">{admin ? 'À valider' : 'En attente'}</span>}
                    {e.status === 'refused' && <span className="shrink-0 rounded-full bg-danger-soft text-danger px-2 py-0.5 text-xs font-semibold">Refusé</span>}
                  </span>
                  <span className="block text-sm text-muted first-letter:uppercase truncate">
                    {formatRange(e.allDay ? `${e.start}T00:00:00` : e.start, e.allDay ? `${e.end}T00:00:00` : e.end, e.allDay)}
                  </span>
                </span>
                <ChevronRight className="w-5 h-5 text-muted shrink-0" />
              </button>
            </li>
          ))}
        </Tile>
      </section>
      <section>
        <h2 className="label mb-2">Conversations</h2>
        <Tile list={chats} error={chatsError} empty="Aucune conversation de groupe.">
          {chats?.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => onOpenChat(t)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-raised">
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-ink truncate">{t.title}</span>
                  <span className="block text-sm text-muted truncate">
                    {authorOf(t) && `${authorOf(t)} : `}
                    {t.last!.text}
                  </span>
                </span>
                <ChevronRight className="w-5 h-5 text-muted shrink-0" />
              </button>
            </li>
          ))}
        </Tile>
      </section>
    </div>
  );
}

function Tile({ list, error, empty, children }: { list: unknown[] | null; error: string | null; empty: string; children: React.ReactNode }) {
  if (error) return <p className="card px-4 py-3 text-sm text-danger">{error}</p>;
  if (!list) return <p className="card px-4 py-3 text-sm text-muted">Chargement…</p>;
  if (!list.length) return <p className="card px-4 py-3 text-sm text-muted">{empty}</p>;
  return <ul className="card divide-y divide-line overflow-hidden">{children}</ul>;
}
