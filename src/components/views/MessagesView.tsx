import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Bell, BellOff, Check, ChevronDown, Copy, LogOut, Pencil, Plus, SendHorizontal, Trash2, UserPlus, Users, X } from 'lucide-react';
import { Avatar } from '../Avatar';
import { CountBadge } from '../CountBadge';
import { EmptyCard, Failure } from '../Feedback';
import { Page, PageHeader } from '../Page';
import { Fab } from '../Fab';
import { Gabian } from '../Gabian';
import { messaging, vpdiveChat, type ChatMember, type ChatMessage, type ChatSummary, type ChatThread } from '../../services/messaging';
import { communityApi, type GroupSummary, type Person } from '../../services/communityApi';
import { vpdive, isSessionLost, type MemberMatch } from '../../services/vpdive';
import { normalizeName, rankByName } from '../../lib/fuzzy';
import { message } from '../../lib/errors';
import { ymd } from '../../lib/dates';
import { gabianGroups, groupChat, inboxPort, isGabianGroup, mergeInbox, projectIdOf } from '../../lib/inbox';
import { groupInbox, useGroupInbox } from '../../hooks/useGroupInbox';
import type { GroupChange } from '../../lib/groupInbox';
import { onMessageInGroup } from '../../lib/push';
import { MemberSearch } from '../dp/MemberSearch';
import { MessageMenu } from '../MessageMenu';
import { useLongPress } from '../../hooks/useLongPress';
import { MenuSheet } from '../MenuSheet';
import type { HeaderMenuItem } from '../HeaderMenu';
import { useConfirm } from '../../hooks/useConfirm';
import { useChatSession } from '../../hooks/useChatSession';

/**
 * Une seule relecture pour tout l'écran : la liste VPDive (première page) et le fil
 * ouvert, ensemble. Les groupes, eux, viennent de la boîte des groupes (relue toutes
 * les minutes pour toute l'appli).
 */
const POLL_MS = 20_000;
/** Deux messages du même auteur à moins de 5 min : le second se range sous le premier, sans nom ni photo. */
const SAME_RUN_MS = 5 * 60_000;

type Me = { uct: string; name: string; picture: string };


// ── Dates ───────────────────────────────────────────────────────

function parseDate(s: string): Date | null {
  if (!s) return null;
  const t = Date.parse(s);
  return isNaN(t) ? null : new Date(t);
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const dayKey = ymd;

/** Date courte de la liste : « 14:05 » aujourd'hui, « hier », sinon « 3 oct. ». */
function listDate(s: string): string {
  const d = parseDate(s);
  if (!d) return '';
  const now = new Date();
  if (sameDay(d, now)) return hhmm(d);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'hier';
  return d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

/** Intitulé d'un jour dans le fil : « samedi 11 octobre ». */
function dayLabel(d: Date): string {
  const now = new Date();
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

/** Un message du fil, envoyé ou encore dans la boîte d'envoi. */
type Shown = ChatMessage & { status?: 'sending' | 'failed'; error?: string };

/** Messages groupés par jour (heure locale), dans l'ordre du fil. */
function byDay(messages: Shown[]): { key: string; date: Date | null; messages: Shown[] }[] {
  const out: { key: string; date: Date | null; messages: Shown[] }[] = [];
  for (const m of messages) {
    const d = parseDate(m.at);
    const key = d ? dayKey(d) : '';
    const last = out[out.length - 1];
    if (last && last.key === key) last.messages.push(m);
    else out.push({ key, date: d, messages: [m] });
  }
  return out;
}

/** Clavier physique : Entrée envoie. Sur téléphone, Entrée va à la ligne. */
const hasFinePointer = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
/** Téléphone : la conversation (ou le choix d'une personne) remplace la liste au lieu de s'afficher à côté (md). */
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** L'autre personne d'une conversation à deux. */
const otherMember = (c: Pick<ChatSummary, 'members'>, me: Me): ChatMember | undefined => c.members.find((m) => m.uct !== me.uct) ?? c.members[0];

function ChatAvatar({ chat, me, size }: { chat: ChatSummary; me: Me; size: 'md' | 'lg' }) {
  if (chat.kind === 'group') {
    // Un groupe : une tuile carrée, les personnes sont rondes. Groupe Gabian : son initiale ; section VPDive : les personnes.
    return (
      <span
        aria-hidden
        className={`${size === 'lg' ? 'w-11 h-11 rounded-xl' : 'w-9 h-9 rounded-[10px] text-sm'} shrink-0 inline-flex items-center justify-center bg-tint border border-line text-brand font-semibold`}
      >
        {isGabianGroup(chat.id) ? ([...chat.title.trim()][0]?.toUpperCase() ?? '#') : <Users className="w-5 h-5" />}
      </span>
    );
  }
  const other = otherMember(chat, me);
  return <Avatar name={other?.name || chat.title} picture={other?.picture} size={size} />;
}

// ── Vue ─────────────────────────────────────────────────────────

export function MessagesView({
  me,
  admin,
  onRead,
  openGroup: groupToOpen = null,
  onGroupOpened,
}: {
  /** Groupe à ouvrir dès que la liste le connaît (tap sur une notification). */
  openGroup?: string | null;
  onGroupOpened?: () => void;
  me: Me;
  /** Admin : supprime tout message d'un groupe (le serveur vérifie). */
  admin: boolean;
  /** Les conversations VPDive lues ici : la pastille de l'onglet se recalcule. */
  onRead: () => void;
}) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [listError, setListError] = useState('');
  const [listLoading, setListLoading] = useState(true);
  const { groups, error: groupsFailure } = useGroupInbox();
  const groupsError = groups === null && groupsFailure !== null && !isSessionLost(groupsFailure) ? message(groupsFailure, 'Les groupes n’ont pas pu être chargés.') : '';
  /** Barre latérale : une nouvelle conversation VPDive, ou un nouveau groupe de discussion. */
  const [composing, setComposing] = useState<false | 'chat' | 'group'>(false);
  const [showMembers, setShowMembers] = useState(false);

  const [draft, setDraft] = useState('');
  /** Message en cours de modification dans le champ de saisie ; `before` : ce qui y était écrit, rendu à la sortie. */
  const [edit, setEditing] = useState<{ id: string; before: string } | null>(null);
  /** Message touché d'un appui long : son panneau d'actions est ouvert. */
  const [pressed, setPressed] = useState<Shown | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  // Les props, lues depuis les minuteries sans les relancer.
  const onReadRef = useRef(onRead);
  const meRef = useRef(me);
  useEffect(() => {
    onReadRef.current = onRead;
    meRef.current = me;
  });

  const endRef = useRef<HTMLDivElement>(null);
  /** Zone des messages : sur ordinateur, elle défile seule (la liste reste en place). */
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollKeyRef = useRef('');

  const [chat, session] = useChatSession<ChatSummary, ChatThread>(
    inboxPort(
      gabianGroups(communityApi, (id) => groups?.find((g) => g.id === id)),
      vpdiveChat(me),
    ),
    {
      // Le fil dit qui a écrit le dernier message : l'aperçu de la liste suit.
      onThread: (id, t) => {
        const last = t.last;
        if (isGabianGroup(id)) {
          const by = last && { uct: last.from, name: t.members.find((m) => m.uct === last.from)?.name ?? '' };
          groupInbox.setLast(projectIdOf(id), last && by ? { by, text: last.text, at: last.at } : null);
        } else if (last) setChats((list) => list && list.map((c) => (c.id === id ? { ...c, last } : c)));
      },
      onSent: (id) => {
        if (id && isGabianGroup(id)) return;
        // Envoyé, mais VPDive ne liste pas encore la conversation : la session l'a fermée, l'historique suit.
        if (id === null) backToList();
        void loadList(true);
        notifyRead();
      },
    },
  );
  const { open, thread, outbox, notice } = chat;
  // Message supprimé entre-temps : la modification s'arrête, le texte corrigé reste dans le champ (à envoyer comme un nouveau message).
  const editing = edit && thread?.messages.some((m) => m.id === edit.id) ? edit : null;

  const notifyRead = () => onReadRef.current();

  // Le groupe ouvert reste lu dans toute l'appli (sa relecture le marque lu côté serveur).
  const openGroupId = open && isGabianGroup(open.id) ? projectIdOf(open.id) : null;
  useEffect(() => {
    groupInbox.setOpen(openGroupId);
    return () => groupInbox.setOpen(null);
  }, [openGroupId]);

  // Le fil ouvert suit dès le message, sans attendre les 20 s.
  useEffect(
    () =>
      onMessageInGroup((id) => {
        if (id === openGroupId) void session.reload(true);
      }),
    [openGroupId, session],
  );

  const loadList = useCallback(
    async (quiet = false) => {
      if (!quiet) {
        setListLoading(true);
        setListError('');
      }
      try {
        // Relecture : la première page suffit, les plus anciennes ne bougent guère.
        const list = await messaging.chats(meRef.current, { quick: quiet });
        // La conversation ouverte reste lue.
        const openId = session.getState().open?.id;
        setChats(list.map((c) => (c.id === openId ? { ...c, unread: false } : c)));
        setListError('');
        onReadRef.current();
      } catch (e) {
        // Session expirée : l'appli ouvre la reconnexion, rien à montrer ici.
        if (isSessionLost(e)) return;
        if (!quiet) setListError(message(e, 'Les conversations n’ont pas pu être chargées.'));
      } finally {
        if (!quiet) setListLoading(false);
      }
    },
    [session],
  );

  // Au montage : tout (les groupes s'ils ont plus d'une minute). Puis, tant que l'onglet est
  // visible, le fil ouvert et les conversations toutes les 20 s ; au retour au premier plan,
  // tout de suite. Les groupes suivent le rythme de la boîte des groupes.
  useEffect(() => {
    void loadList();
    void groupInbox.refresh();
    const tick = () => {
      if (document.hidden) return;
      void loadList(true);
      void session.reload(true);
    };
    const id = window.setInterval(tick, POLL_MS);
    const onVisible = tick;
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadList, session]);


  const openId = open?.id ?? null;
  const inbox = useMemo(() => mergeInbox(groups ?? [], chats ?? []), [groups, chats]);

  /**
   * Bouton Retour du téléphone (Android) : une conversation ouverte, ou le choix
   * d'une personne, revient à la liste au lieu de quitter la Messagerie. Une entrée
   * d'historique est posée en entrant, retirée en sortant (comme hooks/useDialog).
   */
  const pushedRef = useRef(false);
  const enterSubScreen = () => {
    if (pushedRef.current || !isPhone()) return;
    history.pushState({ messages: 'sub' }, '');
    pushedRef.current = true;
  };
  const showList = useCallback(() => {
    session.close();
    setComposing(false);
    setEditing(null);
    setDraft('');
  }, [session]);
  /** Retour à la liste par un bouton : on retire aussi l'entrée d'historique (son popstate referme). */
  const backToList = () => {
    if (pushedRef.current) history.back();
    else showList();
  };
  useEffect(() => {
    const onPop = () => {
      if (!pushedRef.current || history.state?.messages === 'sub') return;
      pushedRef.current = false;
      showList();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [showList]);

  const openChat = async (c: ChatSummary) => {
    enterSubScreen();
    scrollKeyRef.current = '';
    setDraft('');
    setEditing(null);
    setChats((list) => list && list.map((x) => (x.id === c.id ? { ...x, unread: false } : x)));
    if (isGabianGroup(c.id)) groupInbox.markRead(projectIdOf(c.id));
    if (await session.open(c)) notifyRead();
  };

  // Groupe touché dans une notification : la boîte le relit s'il vient d'apparaître (plus membre : rien à ouvrir).
  const openRef = useRef({ openChat, onGroupOpened });
  useEffect(() => {
    openRef.current = { openChat, onGroupOpened };
  });
  useEffect(() => {
    if (!groupToOpen) return;
    let live = true;
    void groupInbox.find(groupToOpen).then((g) => {
      if (!live) return;
      if (g) void openRef.current.openChat(groupChat(g));
      openRef.current.onGroupOpened?.();
    });
    return () => {
      live = false;
    };
  }, [groupToOpen]);

  const startComposing = (kind: 'chat' | 'group' = 'chat') => {
    enterSubScreen();
    session.dismiss();
    setShowMembers(false);
    setComposing(kind);
  };
  const cancelComposing = () => (pushedRef.current ? history.back() : setComposing(false));

  /** Groupe créé : ouvert (undefined : la liste n'a pas pu être relue, il y apparaîtra). */
  const onGroupCreated = (g: GroupSummary | undefined) => {
    setComposing(false);
    if (g) void openChat(groupChat(g));
  };

  /** Groupe quitté ou supprimé (la boîte l'a déjà retiré) : retour à la liste. */
  const onGroupGone = () => {
    setShowMembers(false);
    backToList();
  };

  const onCreated = (c: ChatSummary) => {
    setComposing(false);
    void openChat(c);
    void loadList(true);
  };

  // Défile jusqu'au dernier message à l'ouverture et à chaque nouveau message.
  const messageCount = (thread?.messages.length ?? 0) + outbox.length;
  useLayoutEffect(() => {
    if (!thread) return;
    const key = `${openId}:${messageCount}`;
    if (scrollKeyRef.current === key) return;
    const first = !scrollKeyRef.current;
    scrollKeyRef.current = key;
    const behavior = first ? 'auto' : 'smooth';
    const pane = scrollRef.current;
    if (pane && window.matchMedia('(min-width: 768px)').matches) pane.scrollTo({ top: pane.scrollHeight, behavior });
    else endRef.current?.scrollIntoView({ block: 'end', behavior });
  }, [thread, openId, messageCount]);

  // Zone de saisie qui grandit avec le texte (plafonnée par max-h-32).
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // Le champ a un bord : sa hauteur le compte (border-box), scrollHeight non.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    el.style.overflowY = el.scrollHeight > el.clientHeight ? 'auto' : 'hidden';
  }, [draft, thread]);

  const startEdit = (m: Shown) => {
    setEditing({ id: m.id, before: editing ? editing.before : draft });
    setDraft(m.text);
  };
  // Le champ prend le focus une fois le menu (ou le panneau) refermé.
  const editingId = editing?.id;
  useEffect(() => {
    if (editingId) textareaRef.current?.focus();
  }, [editingId]);
  const stopEdit = () => {
    setDraft(editing?.before ?? '');
    setEditing(null);
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    // locked : premier message d'une nouvelle conversation en route, un second la doublerait.
    if (!open || !thread || !text || chat.locked) return;
    textareaRef.current?.focus();
    if (!editing) {
      setDraft('');
      void session.send(text);
      return;
    }
    // Refusé : le texte reste dans le champ, l'erreur s'affiche au-dessus du fil.
    const unchanged = thread.messages.find((m) => m.id === editing.id)?.text === text;
    if (unchanged || (await session.edit(editing.id, text))) stopEdit();
  };

  const remove = async (m: Shown) => {
    if (!(await confirm({ title: 'Supprimer ce message ?', message: 'Il est effacé pour tous.', confirmLabel: 'Supprimer', danger: true }))) return;
    // Supprimé pendant qu'on le corrigeait : le champ rend ce qui y était écrit avant.
    if ((await session.remove(m.id)) && editing?.id === m.id) stopEdit();
  };

  const onComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && editing) {
      e.preventDefault();
      stopEdit();
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || !hasFinePointer()) return;
    e.preventDefault();
    void send();
  };

  const current = thread ?? open;
  const members = current?.members ?? [];
  const author = (uct: string): { name: string; picture?: string } =>
    uct === me.uct ? { name: me.name, picture: me.picture } : (members.find((m) => m.uct === uct) ?? { name: 'Membre' });
  const shown: Shown[] = thread ? [...thread.messages, ...outbox.map((o) => ({ id: o.id, from: me.uct, text: o.text, at: o.at, status: o.status, error: o.error }))] : [];
  const gabian = !!open && isGabianGroup(open.id);
  /** Ce qu'on peut faire d'un message d'un groupe : son auteur le modifie, son auteur ou un admin le supprime (le serveur vérifie). */
  const writesOn = (m: Shown): HeaderMenuItem[] => {
    // locked : une écriture en cours doit aboutir avant la suivante.
    if (!gabian || m.status || chat.locked) return [];
    const mine = m.from === me.uct;
    return [
      ...(mine ? [{ icon: <Pencil className="w-4 h-4" />, label: 'Modifier', onClick: () => startEdit(m) }] : []),
      ...(mine || admin ? [{ icon: <Trash2 className="w-4 h-4 text-danger" />, label: 'Supprimer', onClick: () => void remove(m) }] : []),
    ];
  };
  // L'appui long remplace la sélection du texte : « Copier » d'abord, sur tout message.
  // shortcut: un refus du presse-papiers est tu, ouvrir la fenêtre « Copiez… » si un membre le signale.
  const copyItem = (m: Shown): HeaderMenuItem => ({
    icon: <Copy className="w-4 h-4" />,
    label: 'Copier',
    immediate: true,
    onClick: () => void navigator.clipboard?.writeText(m.text).catch(() => {}),
  });
  const openGroup = gabian ? groups?.find((g) => g.id === projectIdOf(open.id)) : undefined;
  // Un groupe suit la liste relue (renommé, ou fil lu avant que la liste ne le connaisse).
  const title = openGroup?.name ?? current?.title ?? '';

  const failedFirst = chats === null && !listLoading && !!listError && groups === null && !!groupsError;
  const empty = chats !== null && chats.length === 0 && groups !== null && groups.length === 0 && !open && !composing;

  const muted = new Set(groups?.filter((g) => g.muted).map((g) => g.id));
  const row = (c: ChatSummary) => (
    <InboxRow key={c.id} chat={c} me={me} active={openId === c.id} muted={isGabianGroup(c.id) && muted.has(projectIdOf(c.id))} onOpen={() => void openChat(c)} />
  );
  const toggleMute = (g: GroupSummary) => void groupInbox.setMuted(g.id, !g.muted).catch(() => {});

  return (
    <Page width="wide">
      {/* Téléphone : l'en-tête laisse la place à la conversation ouverte. */}
      <PageHeader
        title="Messagerie"
        className={`mb-4 ${open || composing ? 'hidden md:flex' : ''}`}
        actions={
          !composing &&
          !failedFirst &&
          !empty && (
            <button type="button" onClick={() => startComposing()} className="btn btn-primary">
              <Plus className="w-5 h-5" /> Nouvelle conversation
            </button>
          )
        }
      />

      {failedFirst ? (
        <Failure
          text={
            <>
              La messagerie n’a pas pu être chargée.
              <span className="block mt-1 text-sm text-muted break-words">{listError}</span>
            </>
          }
          onRetry={() => {
            void loadList();
            void groupInbox.refresh({ force: true });
          }}
        />
      ) : empty ? (
        <EmptyCard
          title="Aucune conversation pour l’instant."
          className="max-w-lg mx-auto"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => startComposing()} className="btn btn-primary">
                <Plus className="w-5 h-5" /> Nouvelle conversation
              </button>
              <button type="button" onClick={() => startComposing('group')} className="btn btn-quiet">
                <Users className="w-5 h-5" /> Nouveau groupe
              </button>
            </div>
          }
        />
      ) : (
        // Une seule feuille de papier clair. Ordinateur : la liste à gauche, la conversation à droite, chacune défile de son côté.
        // Téléphone : pas d'overflow-hidden (il casserait les barres collantes), les bords ronds sont repris par l'en-tête et la saisie.
        <div className="paper rounded-2xl shadow-card md:flex md:items-stretch md:h-[calc(100dvh-12.5rem)] md:min-h-96 md:overflow-hidden">
          {/* Barre latérale : groupes puis conversations, ou le choix des personnes d'une nouvelle conversation */}
          <div
            className={`md:w-80 md:shrink-0 md:border-r md:border-line md:bg-raised md:overflow-y-auto md:overscroll-contain ${open && !composing ? 'hidden md:block' : ''}`}
          >
            {composing === 'group' ? (
              <section aria-label="Nouveau groupe" className="p-4">
                <NewGroup me={me} onCancel={cancelComposing} onCreated={onGroupCreated} />
              </section>
            ) : composing ? (
              <section aria-label="Nouvelle conversation" className="p-4">
                <NewChat me={me} onCancel={cancelComposing} onCreated={onCreated} />
              </section>
            ) : (
              <div className="p-2">
                {notice && (
                  <p role={notice.kind === 'failed' ? 'alert' : 'status'} className={`mb-3 px-2 text-sm ${notice.kind === 'failed' ? 'text-danger' : 'text-ok'}`}>
                    {notice.kind === 'failed'
                      ? `Message non envoyé à ${notice.title} : ${notice.error}`
                      : 'Message envoyé. La conversation apparaîtra dans la liste d’ici quelques instants.'}
                  </p>
                )}

                <InboxSection
                  title="Groupes"
                  action={
                    <button type="button" onClick={() => startComposing('group')} className="icon-btn" aria-label="Nouveau groupe">
                      <Plus className="w-4 h-4" />
                    </button>
                  }
                >
                  {groupsError && <RetryLine text={groupsError} onRetry={() => void groupInbox.refresh({ force: true })} />}
                  {inbox.groups.map(row)}
                </InboxSection>

                <InboxSection title="Conversations">
                  {listError && <RetryLine text={listError} onRetry={() => void loadList()} />}
                  {chats === null ? (
                    !listError && (
                      <li className="text-sm text-muted px-2 py-2">Chargement des conversations…</li>
                    )
                  ) : chats.length === 0 ? (
                    <li className="text-sm text-muted px-2 py-2">Aucune conversation pour l’instant.</li>
                  ) : (
                    inbox.chats.map(row)
                  )}
                </InboxSection>
              </div>
            )}
          </div>

          {/* Conversation ouverte */}
          <section aria-label="Conversation" className={`flex-1 min-w-0 md:min-h-0 ${open && !composing ? '' : 'hidden md:block'}`}>
            {!open || !current ? (
              // Rien d'ouvert (ordinateur) : le gabian attend.
              <div className="h-full flex items-center justify-center">
                <Gabian className="w-28" />
              </div>
            ) : (
              <div className="flex flex-col min-h-[calc(100dvh-4.625rem-var(--tab-bar)-env(safe-area-inset-bottom))] sm:min-h-[calc(100dvh-9rem)] md:min-h-0 md:h-full">
                {/* Téléphone : l'en-tête reste sous celui de l'appli (h-14, sm:h-16) quand le fil défile. */}
                <div className="sticky top-14 sm:top-16 md:static z-25 flex items-center gap-2.5 px-2 py-2 md:px-5 md:py-3 bg-surface border-b border-line rounded-t-2xl md:rounded-none">
                  <button type="button" onClick={backToList} className="icon-btn md:hidden" aria-label="Retour aux conversations">
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <ChatAvatar chat={current} me={me} size="md" />
                  <span className="min-w-0 flex-1">
                    <h2 className="font-semibold text-ink leading-tight truncate">{title}</h2>
                    {current.kind === 'group' && (
                      <p className="text-sm text-muted truncate">{/* Groupe Gabian : ses membres, pas les anciens auteurs que le fil nomme aussi. */}
                        {(openGroup ?? (gabian ? open : current)).members.map((m) => (m.uct === me.uct ? 'vous' : firstName(m.name))).join(', ')}</p>
                    )}
                  </span>
                  {openGroup && (
                    <button
                      type="button"
                      onClick={() => toggleMute(openGroup)}
                      aria-pressed={!!openGroup.muted}
                      className="icon-btn"
                      aria-label="Mettre en sourdine"
                      title={openGroup.muted ? 'Réactiver les notifications' : 'Mettre en sourdine'}
                    >
                      {openGroup.muted ? <BellOff className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
                    </button>
                  )}
                  {openGroup?.chat && (
                    <button
                      type="button"
                      onClick={() => setShowMembers((v) => !v)}
                      aria-expanded={showMembers}
                      className="icon-btn"
                      aria-label="Membres du groupe"
                    >
                      <Users className="w-5 h-5" />
                    </button>
                  )}
                </div>

                {openGroup?.chat && showMembers && (
                  <GroupMembers group={openGroup} me={me} admin={admin} onGone={onGroupGone} />
                )}

                {chat.error !== null && (
                  <div className="mt-3 mx-3 md:mx-5 flex flex-wrap items-center gap-3">
                    <p role="alert" className="text-sm text-danger flex-1 min-w-0">
                      {message(chat.error, 'La conversation n’a pas pu être chargée.')}
                    </p>
                    <button type="button" onClick={() => void session.reload()} className="btn btn-quiet">
                      Réessayer
                    </button>
                  </div>
                )}

                {/* Le fil se pose en bas, contre la saisie (mt-auto : un fil plus long que l'écran défile quand même jusqu'en haut). */}
                <div ref={scrollRef} className="flex-1 flex flex-col py-4 px-3 md:px-5 text-[0.9375rem] md:min-h-0 md:overflow-y-auto md:overscroll-contain">
                  {!thread ? (
                    chat.loading && <p className="m-auto text-sm text-muted">Chargement de la conversation…</p>
                  ) : shown.length === 0 ? (
                    <p className="m-auto text-sm text-muted">Aucun message pour l’instant.</p>
                  ) : (
                    <div className="mt-auto space-y-4">
                      {byDay(shown).map((g, gi) => (
                        <div key={`${g.key}-${gi}`}>
                          {g.date && (
                            <div className="flex items-center gap-3 mb-1">
                              <span aria-hidden className="h-px flex-1 bg-line" />
                              <p className="label">{dayLabel(g.date)}</p>
                              <span aria-hidden className="h-px flex-1 bg-line" />
                            </div>
                          )}
                          {g.messages.map((m, i) => {
                            const prev = g.messages[i - 1];
                            const head = !prev || prev.from !== m.from || Date.parse(m.at) - Date.parse(prev.at) > SAME_RUN_MS;
                            return (
                              <MessageRow
                                key={m.id}
                                message={m}
                                author={head ? author(m.from) : null}
                                onRetry={() => void session.retry(m.id)}
                                actions={writesOn(m)}
                                onLongPress={m.status ? undefined : () => setPressed(m)}
                                editing={editing?.id === m.id}
                              />
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                  <div ref={endRef} className="scroll-mb-40 sm:scroll-mb-24" />
                </div>

                {thread && !thread.canRespond && <p className="py-3 px-3 md:px-5 text-sm text-muted border-t border-line">Conversation fermée sur VPDive.</p>}
                {thread && thread.canRespond && (
                  <form onSubmit={(e) => void send(e)} className="sticky bottom-[calc(var(--tab-bar)_+_env(safe-area-inset-bottom))] sm:bottom-0 md:static z-10 bg-surface border-t border-line rounded-b-2xl md:rounded-none px-3 md:px-5 py-3">
                    {editing && (
                      <p className="flex items-center gap-2 pb-1.5 pl-1 text-sm text-muted">
                        <Pencil aria-hidden className="w-4 h-4 text-brand" />
                        <span className="flex-1">Modification</span>
                        <button type="button" onClick={stopEdit} className="icon-btn sm:w-8 sm:h-8" aria-label="Annuler la modification" title="Annuler la modification">
                          <X className="w-4 h-4" />
                        </button>
                      </p>
                    )}
                    <div className="flex items-end gap-2">
                      <label htmlFor="message-draft" className="sr-only">
                        {editing ? 'Votre message, à corriger' : 'Votre message'}
                      </label>
                      <textarea
                        id="message-draft"
                        ref={textareaRef}
                        rows={1}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={onComposerKey}
                        placeholder={`Message à ${current.kind === 'group' ? title : firstName(title)}`}
                        enterKeyHint="enter"
                        maxLength={gabian ? 2000 : undefined}
                        className="field flex-1 min-w-0 h-auto min-h-11 sm:min-h-10 max-h-32 py-2 resize-none leading-relaxed"
                      />
                      <button
                        type="submit"
                        disabled={!draft.trim() || chat.locked}
                        aria-label={editing ? 'Enregistrer la modification' : 'Envoyer'}
                        className="w-11 h-11 sm:w-10 sm:h-10 shrink-0 rounded-full inline-flex items-center justify-center bg-fill text-on-fill hover:bg-fill-hover disabled:bg-raised disabled:text-muted disabled:cursor-not-allowed transition-colors"
                      >
                        {editing ? <Check className="w-5 h-5" /> : <SendHorizontal className="w-5 h-5" />}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>
        </div>
      )}
      {pressed && <MenuSheet label="Message" items={[copyItem(pressed), ...writesOn(pressed)]} onClose={() => setPressed(null)} />}
      {confirmDialog}
      {!open && !composing && !failedFirst && !empty && (
        <Fab label="Nouvelle conversation" onClick={() => startComposing()}>
          <Plus className="w-6 h-6" />
        </Fab>
      )}
    </Page>
  );
}

/** Une section de la barre latérale, repliable ; `action` à droite de son titre. */
function InboxSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const [folded, setFolded] = useState(false);
  return (
    <section aria-label={title} className="mb-3 last:mb-0">
      <div className="flex items-center gap-1">
        <h2 className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setFolded((f) => !f)}
            aria-expanded={!folded}
            className="w-full flex items-center gap-1 px-1 min-h-11 sm:min-h-9 rounded-lg label hover:text-brand"
          >
            <ChevronDown aria-hidden className={`w-4 h-4 transition-transform ${folded ? '-rotate-90' : ''}`} />
            {title}
          </button>
        </h2>
        {action}
      </div>
      {!folded && <ul className="space-y-0.5">{children}</ul>}
    </section>
  );
}

function RetryLine({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <li className="px-2 py-1 flex flex-wrap items-center gap-3">
      <p className="text-sm text-danger flex-1 min-w-0">{text}</p>
      <button type="button" onClick={onRetry} className="btn btn-quiet sm:h-8 text-sm">
        Réessayer
      </button>
    </li>
  );
}

function InboxRow({ chat: c, me, active, muted, onOpen }: { chat: ChatSummary; me: Me; active: boolean; muted: boolean; onOpen: () => void }) {
  const last = c.last;
  const authorName = last && c.kind === 'group' ? firstName(c.members.find((m) => m.uct === last.from)?.name ?? '') : '';
  const who = !last ? '' : last.from === me.uct ? 'Vous : ' : authorName ? `${authorName} : ` : '';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'true' : undefined}
        className={`w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left text-ink transition-colors ${active ? 'bg-surface shadow-card' : 'hover:bg-tint'}`}
      >
        <ChatAvatar chat={c} me={me} size="lg" />
        <span className="flex-1 min-w-0">
          <span className="flex items-baseline gap-2">
            <span className={`flex-1 min-w-0 truncate ${c.unread ? 'font-bold' : 'font-medium'}`}>{c.title}</span>
            {muted && <BellOff className="shrink-0 w-3.5 h-3.5 self-center text-muted" aria-label="en sourdine" role="img" />}
            <span className="shrink-0 text-xs tabular-nums text-muted">{listDate(last?.at ?? c.updatedAt)}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className={`flex-1 min-w-0 block text-sm truncate ${c.unread ? 'text-ink font-medium' : 'text-muted'}`}>{last ? `${who}${last.text}` : 'Aucun message'}</span>
            {c.unread &&
              (c.unreadCount ? (
                <CountBadge count={c.unreadCount} max={99} size="sm" tone="fill" label={`${c.unreadCount} non lu${c.unreadCount > 1 ? 's' : ''}`} />
              ) : (
                <span className="alpha shrink-0 w-3 h-2.5 bg-brand" aria-label="non lu" role="img" />
              ))}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * Un message, à la manière d'un fil d'équipe : photo et nom en tête d'une série, puis le texte seul.
 * Ses actions : trois points au survol (souris), appui long (doigt) ; le texte garde toute la largeur.
 */
function MessageRow({
  message: m,
  author,
  onRetry,
  actions,
  onLongPress,
  editing,
}: {
  message: Shown;
  author: { name: string; picture?: string } | null;
  onRetry: () => void;
  /** Ce que le menu des trois points propose ; vide : pas de menu. */
  actions: HeaderMenuItem[];
  onLongPress?: () => void;
  /** En cours de modification dans le champ de saisie. */
  editing: boolean;
}) {
  const d = parseDate(m.at);
  const press = useLongPress(onLongPress);
  return (
    <div
      {...press}
      className={`group relative flex gap-3 -mx-2 px-2 rounded-lg hover:bg-raised/60 ${onLongPress ? 'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]' : ''} ${editing ? 'bg-raised' : ''} ${author ? 'pt-2 pb-0.5' : 'py-0.5'}`}
    >
      <div className="w-9 shrink-0">
        {author ? (
          <Avatar name={author.name} picture={author.picture} size="md" />
        ) : (
          <span className="block text-right text-xs text-muted tabular-nums leading-relaxed opacity-0 group-hover:opacity-100">{d && !m.status ? hhmm(d) : ''}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        {author && (
          <p className="flex items-baseline gap-2 leading-tight mb-0.5">
            <span className="font-semibold text-ink truncate">{author.name}</span>
            <span className="text-xs text-muted tabular-nums shrink-0">{m.status === 'sending' ? 'Envoi…' : d ? hhmm(d) : ''}</span>
          </p>
        )}
        <p className={`max-w-[72ch] whitespace-pre-wrap break-words text-ink leading-relaxed ${m.status ? 'opacity-60' : ''}`}>
          {m.text}
          {m.edited && <span className="text-xs text-muted"> (modifié)</span>}
        </p>
        {!author && m.status === 'sending' && <p className="text-xs text-muted">Envoi…</p>}
        {m.status === 'failed' && (
          <p className="text-sm text-danger mt-0.5">
            Non envoyé{m.error ? ` : ${m.error}` : ''} —{' '}
            <button type="button" onClick={onRetry} className="font-medium underline underline-offset-2 py-1">
              Réessayer
            </button>
          </p>
        )}
      </div>
      {actions.length > 0 && <MessageMenu items={actions} />}
    </div>
  );
}


// ── Nouvelle conversation ───────────────────────────────────────

/** Choisir une ou plusieurs personnes dans l'annuaire du club (même filtre que « Voir en tant que »). */
function NewChat({
  me,
  onCancel,
  onCreated,
}: {
  me: Me;
  onCancel: () => void;
  onCreated: (c: ChatSummary) => void;
}) {
  const [directory, setDirectory] = useState<MemberMatch[] | null>(null);
  const [dirError, setDirError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<MemberMatch[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    let cancelled = false;
    vpdive.fetchMemberDirectory('messages').then(
      (list) => {
        if (cancelled) return;
        setDirectory(list.filter((m) => m.name !== me.name));
        setDirError('');
      },
      (e) => {
        if (cancelled || isSessionLost(e)) return;
        setDirError(message(e, 'L’annuaire du club n’a pas pu être chargé.'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, me.uct, me.name]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!directory || q.length < 2) return [];
    const exact = directory.filter((m) => normalizeName(m.name).includes(normalizeName(q)));
    const close = rankByName(q, directory, (m) => m.name, 0.6)
      .map((r) => r.item)
      .filter((m) => !exact.includes(m));
    return [...exact, ...close].slice(0, 10);
  }, [directory, query]);

  const isSelected = (m: MemberMatch) => selected.some((s) => s.id === m.id);
  // Une personne à la fois : les groupes se créent dans VPDive.
  const toggle = (m: MemberMatch) => setSelected((s) => (s.some((x) => x.id === m.id) ? [] : [m]));

  const create = async () => {
    if (selected.length === 0 || creating) return;
    setCreating(true);
    setCreateError('');
    try {
      const person = selected[0]!;
      // La messagerie VPDive repère les personnes par leur socket, pas par l'identifiant de l'annuaire.
      const socket = await messaging.recipient(person.name);
      onCreated(messaging.draft({ uct: socket, name: person.name, picture: person.picture }, me));
    } catch (e) {
      if (isSessionLost(e)) return;
      setCreateError(message(e, 'La conversation n’a pas pu être créée.'));
      setCreating(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2 pb-3 border-b border-line mb-3">
        <button type="button" onClick={onCancel} className="icon-btn -ml-2" aria-label="Retour aux conversations">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h2 className="font-semibold text-ink">Nouvelle conversation</h2>
      </div>

      {selected.length > 0 && (
        <ul aria-label="Personne choisie" className="flex flex-wrap gap-2 mb-3">
          {selected.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => toggle(m)}
                aria-label={`Retirer ${m.name}`}
                className="inline-flex items-center gap-1.5 h-11 sm:h-9 pl-2 pr-1.5 rounded-lg border border-field-border bg-tint text-brand text-sm font-medium"
              >
                {m.name}
                <X className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        type="search"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Nom d’un membre"
        aria-label="Rechercher un membre"
        className="field w-full"
      />

      <div className="mt-3">
        {dirError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-danger flex-1 min-w-0">{dirError}</p>
            <button
              type="button"
              onClick={() => {
                setDirError('');
                setAttempt((n) => n + 1);
              }}
              className="btn btn-quiet"
            >
              Réessayer
            </button>
          </div>
        ) : !directory ? (
          <p className="text-sm text-muted">Chargement de l’annuaire…</p>
        ) : query.trim().length < 2 ? (
          <p className="text-sm text-muted">Tapez au moins deux lettres du nom.</p>
        ) : results.length === 0 ? (
          <p className="text-sm text-muted">Aucun membre ne correspond.</p>
        ) : (
          // Une seule personne : un choix unique, présenté comme tel (boutons radio).
          <ul role="radiogroup" aria-label="Destinataire" className="card divide-y divide-line overflow-hidden">
            {results.map((m) => {
              const on = isSelected(m);
              return (
                <li key={m.id} role="none">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => toggle(m)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-raised ${on ? 'bg-tint' : ''}`}
                  >
                    <Avatar name={m.name} picture={m.picture} size="sm" />
                    <span className="flex-1 min-w-0 truncate text-ink">{m.name}</span>
                    <span
                      aria-hidden
                      className={`w-5 h-5 shrink-0 rounded-full border-2 bg-surface transition-all ${on ? 'border-[6px] border-fill' : 'border-field-border'}`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {selected.length > 0 && (
        <div className="sticky bottom-[calc(var(--tab-bar)_+_env(safe-area-inset-bottom))] sm:bottom-0 z-10 bg-surface md:bg-raised border-t border-line rounded-b-2xl md:rounded-none -mx-4 -mb-4 px-4 py-3 mt-4 space-y-3">
          {createError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-danger flex-1 min-w-0">{createError}</p>
              <button type="button" onClick={() => void create()} className="btn btn-quiet">
                Réessayer
              </button>
            </div>
          )}
          <button type="button" onClick={() => void create()} disabled={creating} aria-busy={creating} className="btn btn-primary w-full">
            Écrire à {firstName(selected[0]?.name ?? '')}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Groupes de discussion ───────────────────────────────────────

/** Un groupe de discussion : son nom et les personnes choisies dans l'annuaire du club. */
function NewGroup({ me, onCancel, onCreated }: { me: Me; onCancel: () => void; onCreated: (g: GroupSummary | undefined) => void }) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState<Person[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      onCreated(await groupInbox.create(name, members));
    } catch (err) {
      if (isSessionLost(err)) return;
      setError(message(err, 'Le groupe n’a pas pu être créé.'));
      setCreating(false);
    }
  };

  return (
    <form onSubmit={(e) => void create(e)}>
      <div className="flex items-center gap-2 pb-3 border-b border-line mb-3">
        <button type="button" onClick={onCancel} className="icon-btn -ml-2" aria-label="Retour aux conversations">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h2 className="font-semibold text-ink">Nouveau groupe</h2>
      </div>

      <label htmlFor="group-name" className="label block mb-1">
        Nom
      </label>
      <input id="group-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="field w-full mb-4" />

      <p className="label mb-2">Membres</p>
      {members.length > 0 && (
        <ul aria-label="Membres choisis" className="flex flex-wrap gap-2 mb-3">
          {members.map((m) => (
            <li key={m.uct}>
              <button
                type="button"
                onClick={() => setMembers((list) => list.filter((x) => x.uct !== m.uct))}
                aria-label={`Retirer ${m.name}`}
                className="inline-flex items-center gap-1.5 h-11 sm:h-9 pl-2 pr-1.5 rounded-lg border border-field-border bg-tint text-brand text-sm font-medium"
              >
                {m.name}
                <X className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <MemberSearch excludedLabel="déjà dans le groupe" exclude={[me.uct, ...members.map((m) => m.uct)]} onPick={(m) => setMembers((list) => [...list, { uct: m.id, name: m.name }])} />

      <div className="sticky bottom-[calc(var(--tab-bar)_+_env(safe-area-inset-bottom))] sm:bottom-0 z-10 bg-surface md:bg-raised border-t border-line rounded-b-2xl md:rounded-none -mx-4 -mb-4 px-4 py-3 mt-4 space-y-3">
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={!name.trim() || creating} aria-busy={creating} className="btn btn-primary w-full">
          Créer le groupe
        </button>
      </div>
    </form>
  );
}

/** Les membres d'un groupe de discussion : chacun en ajoute et peut partir ; son créateur et les admins le renomment ou le suppriment. */
function GroupMembers({
  group,
  me,
  admin,
  onGone,
}: {
  group: GroupSummary;
  me: Me;
  admin: boolean;
  onGone: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { confirm, confirmDialog } = useConfirm();
  const manager = admin || group.byUct === me.uct;

  const run = async (c: GroupChange, after: () => void = () => {}) => {
    setBusy(true);
    setError('');
    try {
      await groupInbox.change(c);
      after();
    } catch (e) {
      if (!isSessionLost(e)) setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (!renaming?.trim()) return;
    void run({ op: 'rename', id: group.id, name: renaming }, () => setRenaming(null));
  };

  const remove = async () => {
    if (await confirm({ title: `Supprimer le groupe « ${group.name} » ?`, message: 'Ses messages sont effacés pour tous.', confirmLabel: 'Supprimer', danger: true })) {
      void run({ op: 'delete', id: group.id }, onGone);
    }
  };

  return (
    <div className="py-3 px-3 md:px-5 border-b border-line bg-raised space-y-3">
      <ul className="flex flex-wrap gap-2">
        {group.members.map((p) => (
          <li key={p.uct} className="inline-flex items-center gap-2 rounded-full bg-surface border border-line pl-1 pr-3 py-1 text-sm text-ink">
            <Avatar name={p.name} size="sm" />
            {p.uct === me.uct ? 'Vous' : p.name}
          </li>
        ))}
      </ul>

      {adding ? (
        <div className="space-y-2">
          <MemberSearch
            excludedLabel="déjà dans le groupe"
            exclude={group.members.map((p) => p.uct)}
            onPick={(m) => {
              setAdding(false);
              void run({ op: 'add', id: group.id, member: { uct: m.id, name: m.name } });
            }}
          />
          <button type="button" onClick={() => setAdding(false)} className="btn btn-quiet text-sm">
            Annuler
          </button>
        </div>
      ) : renaming !== null ? (
        <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
          <label htmlFor="group-rename" className="sr-only">
            Nom du groupe
          </label>
          <input id="group-rename" autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={80} className="field flex-1 min-w-40" />
          <button type="submit" disabled={busy || !renaming.trim()} className="btn btn-primary">
            Enregistrer
          </button>
          <button type="button" onClick={() => setRenaming(null)} className="btn btn-quiet">
            Annuler
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setAdding(true)} disabled={busy} className="btn btn-quiet text-sm">
            <UserPlus className="w-4 h-4" /> Ajouter
          </button>
          {manager && (
            <button type="button" onClick={() => setRenaming(group.name)} disabled={busy} className="btn btn-quiet text-sm">
              <Pencil className="w-4 h-4" /> Renommer
            </button>
          )}
          <button type="button" onClick={() => void run({ op: 'leave', id: group.id }, onGone)} disabled={busy} className="btn btn-quiet text-sm">
            <LogOut className="w-4 h-4" /> Quitter le groupe
          </button>
          {manager && (
            <button type="button" onClick={() => void remove()} disabled={busy} className="btn btn-quiet text-sm text-danger">
              <Trash2 className="w-4 h-4" /> Supprimer
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {confirmDialog}
    </div>
  );
}
