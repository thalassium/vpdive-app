import { message } from './errors';
import { isSessionLost } from '../services/vpdive/transport';

/**
 * La conversation ouverte et ses envois, sans écran ni service : la messagerie
 * (VPDive, ou celle de Gabian) passe par le port.
 *
 * Une seule règle contre les courses : toute réponse qui arrive après qu'on a
 * changé de conversation (ou fermé) est ignorée ; un échec d'envoi, lui, ne l'est pas :
 * il devient un avis qui nomme la conversation quittée.
 */
export interface ChatPort<T> {
  read(id: string): Promise<T>;
  /**
   * Envoie. Renvoie l'id de la conversation (le vrai si c'était un brouillon),
   * et le fil si le service le rend ; null : envoyé, mais la conversation n'est
   * pas encore joignable.
   */
  send(id: string, text: string): Promise<{ id: string; thread?: T } | null>;
  /** Retire un message ; rend le fil. */
  remove?(id: string, messageId: string): Promise<T>;
  /** Remplace le texte d'un message ; rend le fil. */
  edit?(id: string, messageId: string, text: string): Promise<T>;
  /** Vrai : la conversation n'existe qu'au premier message, un second la doublerait. */
  isDraft?(id: string): boolean;
}

export interface Outgoing {
  id: string;
  text: string;
  at: string;
  status: 'sending' | 'failed';
  error?: string;
}

/** Avis hors de la conversation ouverte : message parti vers une conversation pas encore listée, ou échec dans une conversation quittée. */
export type ChatNotice = { kind: 'sent' } | { kind: 'failed'; title: string; error: string };

export interface ChatState<S, T> {
  open: S | null;
  thread: T | null;
  loading: boolean;
  /** Dernier échec de lecture du fil, ou d'une modification ou suppression de message ; null sinon. */
  error: unknown;
  outbox: Outgoing[];
  /** Envoyer bloqué : une écriture en cours doit aboutir avant la suivante. */
  locked: boolean;
  notice: ChatNotice | null;
}

type Ref = { id: string; title: string };

export interface ChatSessionOptions<T> {
  /** Fil lu (ouverture, relecture, après un envoi). */
  onThread?: (id: string, thread: T) => void;
  /** Message envoyé ; null : la conversation n'est pas encore joignable. */
  onSent?: (id: string | null) => void;
}

export function createChatSession<S extends Ref, T>(port: ChatPort<T>, opts: ChatSessionOptions<T> = {}) {
  let state: ChatState<S, T> = { open: null, thread: null, loading: false, error: null, outbox: [], locked: false, notice: null };
  const listeners = new Set<() => void>();
  /** Change à chaque ouverture ou fermeture : une réponse d'une autre époque est périmée. */
  let epoch = 0;
  let nextTemp = 0;
  /** Modification ou suppression en cours : rien n'est montré avant la réponse, Envoyer reste bloqué. */
  let writing = false;

  const set = (patch: Partial<ChatState<S, T>>) => {
    const next = { ...state, ...patch };
    const open = next.open;
    next.locked = writing || (!!open && !!port.isDraft?.(open.id) && next.outbox.some((o) => o.status === 'sending'));
    state = next;
    listeners.forEach((l) => l());
  };
  const outboxSet = (id: string, patch: Partial<Outgoing>) => set({ outbox: state.outbox.map((o) => (o.id === id ? { ...o, ...patch } : o)) });

  async function load(at: number, id: string, quiet: boolean): Promise<boolean> {
    if (!quiet) set({ loading: true, error: null });
    try {
      const t = await port.read(id);
      if (at !== epoch) return false;
      set({ thread: t, error: null });
      opts.onThread?.(id, t);
      return true;
    } catch (e) {
      // Session expirée : l'appli ouvre la reconnexion, rien à montrer ici.
      if (isSessionLost(e) || at !== epoch) return false;
      if (!quiet) set({ error: e });
      return false;
    } finally {
      if (!quiet && at === epoch) set({ loading: false });
    }
  }

  /** Après une écriture réussie : l'id réel, le fil à jour ; null : la conversation se ferme et un avis le dit. */
  async function reconcile(at: number, id: string, r: { id: string; thread?: T } | null) {
    // Envoyé, mais pas encore joignable : la conversation se ferme plutôt que de
    // montrer un fil vide qui laisserait croire à un échec (et inviterait à renvoyer).
    if (r === null) {
      close();
      set({ notice: { kind: 'sent' } });
      return;
    }
    if (r.id !== id) set({ open: { ...state.open!, id: r.id } });
    if (r.thread === undefined) await load(at, r.id, true);
    else if (at === epoch) {
      set({ thread: r.thread });
      opts.onThread?.(r.id, r.thread);
    }
  }

  /** Échec d'une écriture. Vrai s'il revient à la conversation ouverte. */
  function failed(at: number, title: string, e: unknown): boolean {
    // Session expirée : l'appli ouvre la reconnexion ; ni avis ni erreur, l'écriture se refera après.
    if (isSessionLost(e)) return false;
    // Conversation quittée entre-temps : sa boîte d'envoi est vidée, l'échec ne doit pas passer inaperçu.
    if (at !== epoch) {
      set({ notice: { kind: 'failed', title, error: message(e) } });
      return false;
    }
    return true;
  }

  async function deliver(tempId: string, text: string): Promise<boolean> {
    const at = epoch;
    const { id, title } = state.open!;
    try {
      const r = await port.send(id, text);
      if (at !== epoch) return false;
      await reconcile(at, id, r);
      set({ outbox: state.outbox.filter((o) => o.id !== tempId) });
      opts.onSent?.(r && r.id);
      return true;
    } catch (e) {
      // Session perdue : le message reste à renvoyer, sans texte d'erreur.
      if (failed(at, title, e)) outboxSet(tempId, { status: 'failed', error: message(e, '') });
      else if (at === epoch && isSessionLost(e)) outboxSet(tempId, { status: 'failed', error: '' });
      return false;
    }
  }

  /** Modifie ou retire un message : le fil rendu fait foi, l'échec va dans error. */
  async function write(run: (id: string) => Promise<T>): Promise<boolean> {
    if (!state.open || state.locked) return false;
    const at = epoch;
    const { id, title } = state.open;
    writing = true;
    set({ error: null });
    try {
      const thread = await run(id);
      if (at !== epoch) return false;
      await reconcile(at, id, { id, thread });
      return true;
    } catch (e) {
      if (failed(at, title, e)) set({ error: e });
      return false;
    } finally {
      if (at === epoch) {
        writing = false;
        set({});
      }
    }
  }

  function close() {
    epoch++;
    writing = false;
    set({ open: null, thread: null, error: null, outbox: [], loading: false });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Ouvre une conversation ; vrai quand son fil est lu et qu'elle est toujours ouverte. */
    open(chat: S): Promise<boolean> {
      epoch++;
      writing = false;
      set({ open: chat, thread: null, error: null, outbox: [], notice: null });
      return load(epoch, chat.id, false);
    },

    /** Retour à la liste ; l'avis reste. */
    close,

    /** Relit le fil ouvert ; quiet (minuterie) : sans « Chargement », échec tu. */
    reload(quiet = false): Promise<boolean> {
      if (!state.open) return Promise.resolve(false);
      return load(epoch, state.open.id, quiet);
    },

    /** Retire l'avis (nouvelle conversation commencée). */
    dismiss() {
      if (state.notice) set({ notice: null });
    },

    /** Envoie dans la conversation ouverte ; vrai une fois le message dans le fil. */
    send(text: string): Promise<boolean> {
      if (!text.trim()) return Promise.resolve(false);
      if (!state.open || state.locked) return Promise.resolve(false);
      const tempId = `local-${++nextTemp}`;
      set({ outbox: [...state.outbox, { id: tempId, text, at: new Date().toISOString(), status: 'sending' }] });
      return deliver(tempId, text);
    },

    /** Renvoie un message de la boîte d'envoi. */
    retry(tempId: string): Promise<boolean> {
      const item = state.outbox.find((o) => o.id === tempId);
      if (!state.open || !item) return Promise.resolve(false);
      outboxSet(tempId, { status: 'sending', error: undefined });
      return deliver(tempId, item.text);
    },

    /** Retire un message ; vrai une fois le fil à jour. */
    remove(messageId: string): Promise<boolean> {
      const remove = port.remove;
      if (!remove) return Promise.resolve(false);
      return write((id) => remove(id, messageId));
    },

    /** Remplace le texte d'un message ; vrai une fois le fil à jour. */
    edit(messageId: string, text: string): Promise<boolean> {
      const edit = port.edit;
      if (!edit || !text.trim()) return Promise.resolve(false);
      return write((id) => edit(id, messageId, text));
    },
  };
}
