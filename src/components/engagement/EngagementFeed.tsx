import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { communityApi, type ClubEvent, type GroupSummary, type Person, type WorkGroup } from '../../services/communityApi';
import { formatRange } from '../../lib/calendarLinks';
import { ymd } from '../../lib/dates';
import { message } from '../../lib/errors';
import { isSessionLost } from '../../services/vpdive';
import { groupInbox, useGroupInbox } from '../../hooks/useGroupInbox';

type Last = NonNullable<GroupSummary['last']>;

const EVENTS_SHOWN = 4;
const CHATS_SHOWN = 3;

/**
 * Les deux tuiles de l'onglet Engagement : les prochains événements proposés
 * dans l'appli (avec leur statut), et le dernier message des projets du membre.
 */
export function EngagementFeed({
  me,
  admin,
  groups,
  clubChanges,
  onOpenEvent,
  onOpenChat,
}: {
  me: Person;
  admin: boolean;
  groups: WorkGroup[] | null;
  clubChanges: number;
  onOpenEvent: (e: ClubEvent) => void;
  /** Vers le groupe du projet dans la Messagerie. */
  onOpenChat: (groupId: string) => void;
}) {
  const [events, setEvents] = useState<ClubEvent[] | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const { groups: mine, error: mineError } = useGroupInbox();
  // Le dernier message de chaque projet du membre (pas ses groupes de discussion, privés à la Messagerie).
  const chats = mine && mine.flatMap((g) => (g.last && !g.chat ? [{ id: g.id, last: g.last }] : [])).sort((a, b) => b.last.at.localeCompare(a.last.at));
  const chatsError = mine === null && mineError !== null && !isSessionLost(mineError) ? message(mineError) : null;
  // Identifiants des projets du membre (null : projets pas encore lus) : l'effet relit les fils quand ils changent.
  const mineKey = groups && groups.filter((g) => g.members.some((m) => m.uct === me.uct)).map((g) => g.id).join(',');

  useEffect(() => {
    let live = true;
    const from = new Date();
    const today = ymd(from);
    communityApi.events(today, ymd(new Date(from.getFullYear(), from.getMonth() + 6, from.getDate()))).then(
      // Le serveur ne rend déjà que ce que l'appelant peut voir ; un admin reçoit aussi les anciennes demandes en attente.
      (r) => live && setEvents(r.events.filter((e) => e.end.slice(0, 10) >= today).slice(0, EVENTS_SHOWN)),
      (e) => live && !isSessionLost(e) && setEventsError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [clubChanges]);

  // La boîte des groupes, relue si elle a plus d'une minute ; tout de suite si le membre rejoint ou quitte un projet.
  const seenKey = useRef<string | null>(null);
  useEffect(() => {
    if (mineKey === null) return;
    void groupInbox.refresh({ force: seenKey.current !== null && seenKey.current !== mineKey });
    seenKey.current = mineKey;
  }, [mineKey]);

  const shown = chats && chats.flatMap(({ id, last }) => groups?.filter((g) => g.id === id).map((group) => ({ group, last })) ?? []).slice(0, CHATS_SHOWN);
  const authorOf = (m: Last) => (m.by.uct === me.uct ? 'Vous' : m.by.name.split(' ')[0]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <section>
        <h2 className="label mb-2">Événements</h2>
        <Tile tone="[--surface:var(--sheet)]" list={events} error={eventsError} empty="Aucun événement à venir.">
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
        <h2 className="label mb-2">Discussions</h2>
        <Tile tone="paper" list={shown} error={chatsError} empty="Aucune discussion dans vos projets.">
          {shown?.map(({ group, last }) => (
            <li key={group.id}>
              <button type="button" onClick={() => onOpenChat(group.id)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-raised">
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-ink truncate">{group.name}</span>
                  <span className="block text-sm text-muted truncate">
                    {authorOf(last)} : {last.text}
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

function Tile({ tone, list, error, empty, children }: { tone: string; list: unknown[] | null; error: string | null; empty: string; children: React.ReactNode }) {
  if (error) return <p className={`card ${tone} px-4 py-3 text-sm text-danger`}>{error}</p>;
  if (!list) return <p className={`card ${tone} px-4 py-3 text-sm text-muted`}>Chargement…</p>;
  if (!list.length) return <p className={`card ${tone} px-4 py-3 text-sm text-muted`}>{empty}</p>;
  return <ul className={`card ${tone} divide-y divide-line overflow-hidden`}>{children}</ul>;
}
