import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Award, Bell, ExternalLink, Eye, FolderOpen, IdCard, LogOut, Settings } from 'lucide-react';
import { disablePush, enablePush, isSubscribed, pushBlocker, type PushBlocker } from '../../lib/push';
import type { HeaderMenuItem } from '../HeaderMenu';
import { MENU_ITEM_CLS } from '../menuKeys';
import { vpdive, isSessionLost, type EmergencyContact, type MemberDocument, type MemberInfo, type Session } from '../../services/vpdive';
import { ymd } from '../../lib/dates';
import type { AppRole, Me } from '../../services/appApi';
import { ViewAsPicker, type ViewAsPick } from '../AccountMenu';
import { Dialog } from '../Dialog';
import { Avatar } from '../Avatar';
import { message } from '../../lib/errors';
import { Failure } from '../Feedback';
import { Page, PageHeader } from '../Page';
import { Box, DocumentList, InfoList, QualsList, Skeleton } from '../member/MemberBlocks';
import { fromProfile, fromRoster, hasAny, type Quals } from '../member/quals';

/** Lignes de la liste des actions du compte, en bas du profil. */
const rowClass = 'w-full flex items-center gap-3 px-4 min-h-12 text-left font-medium hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus';

/** Ma page profil sur VPDive : informations, documents, niveaux. */
const VPDIVE_URL = 'https://septentrion-env.vpdive.com/app/profile';

/** Ma fiche telle que l'écran la montre. */
interface FileState {
  /** undefined : en cours ; null : rien trouvé. */
  quals: Quals | null | undefined;
  qualsError: string | null;
  /** undefined : en cours ; null : fiche VPDive inaccessible. */
  documents: MemberDocument[] | null | undefined;
  /** undefined : en cours ; null : fiche VPDive inaccessible. */
  info: MemberInfo | null | undefined;
}
const LOADING: FileState = { quals: undefined, qualsError: null, documents: undefined, info: undefined };

/**
 * Ma fiche VPDive (« Mon profil ») : niveaux et documents déposés. À défaut, la fiche
 * membre (admins), puis la liste des inscrits d'une sortie pour les niveaux. `show`
 * montre ce qui est déjà su (documents, informations) avant la fin des recours.
 * null : session perdue (déjà signalée), ou écran fermé entre-temps.
 */
async function readMyFile(
  meUct: string | null,
  userId: number | null,
  live: () => boolean,
  show: (patch: Partial<FileState>) => void,
): Promise<FileState | null> {
  let documents: FileState['documents'] = null;
  let info: FileState['info'] = null;
  let found: Quals | null = null;
  if (meUct) {
    try {
      const file = await vpdive.myFile(meUct);
      found = fromProfile(file.profile);
      documents = file.documents;
      info = file.info;
      show({ documents, info });
    } catch (e) {
      if (!live() || isSessionLost(e)) return null;
      show({ documents: null, info: null });
      try {
        found = fromProfile(await vpdive.memberProfile(meUct));
      } catch (e2) {
        // Refusée aux simples membres (403) : on passe à la liste des inscrits.
        if (!live() || isSessionLost(e2)) return null;
      }
    }
  } else {
    show({ documents: null, info: null });
  }
  // Dernier recours pour les niveaux : la liste des inscrits de ma prochaine sortie.
  if (!hasAny(found) && userId !== null) {
    try {
      const to = new Date();
      to.setDate(to.getDate() + 90);
      const first = (await vpdive.fetchEvents(ymd(new Date()), ymd(to))).find((ev) => ev.registered);
      if (first) {
        const entry = (await vpdive.fetchRoster(first.token)).find((r) => r.id === String(userId));
        if (entry) found = fromRoster(entry);
      }
    } catch (e) {
      if (!live() || isSessionLost(e)) return null;
      return { quals: undefined, qualsError: message(e), documents, info };
    }
  }
  return { quals: hasAny(found) ? found : null, qualsError: null, documents, info };
}

/**
 * Ma fiche, lue à l'ouverture du profil et relue sur demande (« Réessayer »). Autre
 * membre ou relecture : l'écran repasse « en cours » pendant le rendu, la lecture part
 * dans l'effet et n'écrit plus rien une fois le profil fermé.
 */
function useMyFile(meUct: string | null, userId: number | null) {
  const [state, setState] = useState<FileState>(LOADING);
  const [attempt, setAttempt] = useState(0);
  const key = `${meUct}|${userId}|${attempt}`;
  const [readKey, setReadKey] = useState(key);
  if (readKey !== key) {
    setReadKey(key);
    setState(LOADING);
  }
  useEffect(() => {
    let live = true;
    void readMyFile(meUct, userId, () => live, (patch) => live && setState((s) => ({ ...s, ...patch }))).then((done) => {
      if (live && done) setState(done);
    });
    return () => {
      live = false;
    };
  }, [meUct, userId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}

export function ProfileView({
  session,
  me,
  picture,
  onPicture,
  role,
  adminItems,
  onViewAs,
  onLogout,
}: {
  session: Session;
  me: Me | null;
  picture?: string;
  /** Photo relue sur VPDive à l'ouverture du profil : l'appli la reprend (en-tête, onglet). */
  onPicture?: (picture: string) => void;
  /** Rôle réel dans l'appli (pas celui qu'on simule) : « Voir en tant que » pour un super-admin. */
  role: AppRole;
  /** Téléphone : les écrans du menu Admin, qui n'a pas de place dans l'en-tête. */
  adminItems?: HeaderMenuItem[];
  onViewAs: (pick: ViewAsPick) => void;
  onLogout: () => void;
}) {
  const [viewAsOpen, setViewAsOpen] = useState(false);
  const viewAsTitleId = useId();
  /** Photo relue à chaque ouverture du profil (changée sur VPDive entre-temps) ; undefined tant qu'elle n'est pas relue. */
  const [freshPicture, setFreshPicture] = useState<string | undefined>(undefined);
  const onPictureRef = useRef(onPicture);
  useEffect(() => {
    onPictureRef.current = onPicture;
  });
  useEffect(() => {
    let live = true;
    vpdive.refreshPicture().then(
      (p) => {
        if (!live) return;
        setFreshPicture(p);
        onPictureRef.current?.(p);
      },
      (e) => live && !isSessionLost(e) && console.warn('Photo non relue :', e),
    );
    return () => {
      live = false;
    };
  }, []);
  const { quals, qualsError, documents, info, reload } = useMyFile(me?.uct ?? null, session.userId);

  const name = `${session.firstName} ${session.lastName}`.trim() || me?.name || session.email;
  const roleLabel = me?.role === 'superadmin' ? 'Super-admin' : me?.role === 'admin' ? 'Admin' : null;

  return (
    <Page>
      <PageHeader title="Profil" />

      {/* Identité */}
      <div className="mt-6 flex items-center gap-4">
        <Avatar name={name} picture={freshPicture ?? picture ?? session.picture} size="xl" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xl font-semibold text-ink">{name}</p>
            {roleLabel && <span className="rounded-md bg-tint text-brand text-sm font-semibold px-1.5">{roleLabel}</span>}
          </div>
          {session.email && <p className="text-sm text-muted truncate">{session.email}</p>}
          {session.clubName && <p className="text-sm text-muted">{session.clubName}</p>}
        </div>
      </div>

      <div className="mt-6 space-y-3">
        {adminItems && adminItems.length > 0 && (
          <div className="sm:hidden">
            <Box icon={<Settings className="w-5 h-5" />} title="Admin">
              <div className="py-1">
                {adminItems.map((it) => (
                  <button key={it.label} type="button" onClick={it.onClick} className={MENU_ITEM_CLS}>
                    <span className="text-brand shrink-0">{it.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-ink">{it.label}</span>
                      {it.hint && <span className="block text-sm text-muted">{it.hint}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </Box>
          </div>
        )}
        {/* Mes infos : ce que VPDive sait de moi ; se modifie sur VPDive */}
        <Box icon={<IdCard className="w-5 h-5" />} title="Mes infos">
          {info === undefined ? (
            <Skeleton rows={2} />
          ) : info === null ? (
            <div className="p-4">
              <p className="text-muted">Vos informations ne sont pas accessibles depuis l’appli.</p>
            </div>
          ) : (
            <InfoList info={info} />
          )}
          <EmergencyBlock />
          <div className="px-4 pb-4">
            <a href={VPDIVE_URL} target="_blank" rel="noreferrer" className="btn btn-quiet">
              <ExternalLink className="w-4 h-4" />
              Modifier sur VPDive
            </a>
          </div>
        </Box>

        <Box icon={<Award className="w-5 h-5" />} title="Mes niveaux">
          <div className="p-4">
            {qualsError ? (
              <Failure look="line" text={qualsError} onRetry={reload} />
            ) : quals === undefined ? (
              <div aria-hidden className="h-14 rounded-lg animate-pulse bg-raised" />
            ) : quals === null ? (
              <p className="text-muted">Les niveaux s’affichent dès votre prochaine inscription à une sortie.</p>
            ) : (
              <QualsList quals={quals} />
            )}
          </div>
        </Box>

        {/* Mes documents : ceux que le membre a déposés sur VPDive ; le lien ouvre le fichier */}
        <Box icon={<FolderOpen className="w-5 h-5" />} title="Mes documents" count={documents?.length}>
          {documents === undefined ? (
            <Skeleton rows={2} />
          ) : documents === null || documents.length === 0 ? (
            <div className="p-4">
              <p className="text-muted">
                {documents === null ? 'Vos documents ne sont pas accessibles depuis l’appli.' : 'Aucun document déposé sur VPDive.'}
              </p>
              <a href={VPDIVE_URL} target="_blank" rel="noreferrer" className="btn btn-quiet mt-3">
                <ExternalLink className="w-4 h-4" />
                Déposer un document sur VPDive
              </a>
            </div>
          ) : (
            <DocumentList documents={documents} />
          )}
        </Box>
      </div>

      {/* Réglages et compte */}
      <section className="mt-8">
        {viewAsOpen && (
          <Dialog label="Voir en tant que" titleId={viewAsTitleId} onClose={() => setViewAsOpen(false)} className="h-dvh sm:h-auto sm:max-w-md">
            <ViewAsPicker
              titleId={viewAsTitleId}
              backLabel="Fermer"
              onBack={() => setViewAsOpen(false)}
              onPick={(pick) => {
                setViewAsOpen(false);
                onViewAs(pick);
              }}
              onSheet={() => setViewAsOpen(false)}
            />
          </Dialog>
        )}
        <ul className="card divide-y divide-line overflow-hidden">
          <li>
            <PushRow />
          </li>
          <li>
            <a href={VPDIVE_URL} target="_blank" rel="noreferrer" className={`${rowClass} text-ink`}>
              <ExternalLink className="w-5 h-5 text-muted" />
              Ouvrir mon profil sur VPDive
            </a>
          </li>
          {role === 'superadmin' && (
            <li>
              <button type="button" onClick={() => setViewAsOpen(true)} className={`${rowClass} text-ink`}>
                <Eye className="w-5 h-5 text-muted" />
                Voir en tant que…
              </button>
            </li>
          )}
          <li>
            <button type="button" onClick={onLogout} className={`${rowClass} text-danger`}>
              <LogOut className="w-5 h-5" />
              Se déconnecter
            </button>
          </li>
        </ul>
      </section>
    </Page>
  );
}

const BLOCKED: Record<PushBlocker, string> = {
  'home-screen': 'Sur iPhone, ajoutez d’abord Gabian à l’écran d’accueil (Partager, puis « Sur l’écran d’accueil »).',
  unsupported: 'Ce navigateur ne reçoit pas de notifications.',
  denied: 'Les notifications sont bloquées pour Gabian dans les réglages du navigateur.',
  'off-server': 'Les notifications ne sont pas encore disponibles.',
};

/** Notifications des messages de groupe sur cet appareil. */
function PushRow() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<PushBlocker | null>(() => pushBlocker());
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void isSubscribed().then((v) => live && setOn(v), () => live && setOn(false));
    return () => {
      live = false;
    };
  }, []);

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (on) {
        await disablePush();
        setOn(false);
      } else {
        const why = await enablePush();
        setBlocked(why);
        setOn(!why);
      }
    } catch (e) {
      if (!isSessionLost(e)) setError(message(e, 'Les notifications n’ont pas pu être activées.'));
    } finally {
      setBusy(false);
    }
  };

  const checked = !!on && !blocked;
  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-3 min-h-6">
        <Bell className="w-5 h-5 text-muted shrink-0" />
        <span id="push-label" className="flex-1 font-medium text-ink">
          Notifications des groupes
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby="push-label"
          disabled={busy || on === null || (!!blocked && blocked !== 'off-server')}
          onClick={() => void toggle()}
          className="max-sm:min-h-11 max-sm:min-w-11 inline-flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span className={`w-9 h-5 rounded-full relative transition-colors ${checked ? 'bg-fill ring-1 ring-brand' : 'bg-raised ring-1 ring-field-border'}`} aria-hidden>
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${checked ? 'left-[1.125rem]' : 'left-0.5'}`} />
          </span>
        </button>
      </div>
      {(blocked || error) && <p className={`mt-1 ml-8 text-sm ${error ? 'text-danger' : 'text-muted'}`}>{error || (blocked && BLOCKED[blocked])}</p>}
    </div>
  );
}

const NO_CONTACT: EmergencyContact = { firstName: '', lastName: '', phone: '', cellphone: '', link: '' };
const telHref = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;

/**
 * Personne à contacter en cas d'urgence : lue et enregistrée sur VPDive, comme
 * sur sa page « Mon profil » (même formulaire, mêmes champs).
 *
 * VPDive enregistre les cinq champs ensemble : tant que la lecture n'a pas
 * réussi, la modification est fermée (un formulaire vide écraserait le contact
 * existant).
 */
function EmergencyBlock() {
  /** undefined : en cours ; null : illisible. */
  const [contact, setContact] = useState<EmergencyContact | null | undefined>(undefined);
  const [draft, setDraft] = useState<EmergencyContact | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Aucun numéro saisi : les deux champs de téléphone sont signalés, reliés au message d'erreur. */
  const [noPhone, setNoPhone] = useState(false);
  const errorId = useId();

  // À l'ouverture, le contact est déjà en lecture (undefined) ; « réessayer » l'y remet avant de relire.
  useEffect(() => {
    let cancelled = false;
    vpdive.myEmergencyContact().then(
      (c) => !cancelled && setContact(c),
      (e) => !cancelled && !isSessionLost(e) && setContact(null),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const filled = !!contact && Object.values(contact).some(Boolean);
  const save = async () => {
    if (!draft) return;
    if (!draft.phone.trim() && !draft.cellphone.trim()) {
      setNoPhone(true);
      setError('Indiquez au moins un numéro de téléphone.');
      return;
    }
    setNoPhone(false);
    setSaving(true);
    setError(null);
    try {
      await vpdive.saveEmergencyContact(draft);
      setContact(draft);
      setDraft(null);
      setSaved(true);
    } catch (e) {
      if (!isSessionLost(e)) setError(message(e));
    } finally {
      setSaving(false);
    }
  };

  const field = (key: keyof EmergencyContact, label: string, type = 'text', placeholder = '') => {
    const invalid = noPhone && (key === 'phone' || key === 'cellphone');
    return (
      <label className="block">
        <span className="label block mb-1">{label}</span>
        <input
          type={type}
          value={draft?.[key] ?? ''}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(e) => setDraft((d) => ({ ...(d ?? NO_CONTACT), [key]: e.target.value }))}
          className={`field w-full ${invalid ? 'border-danger' : ''}`}
        />
      </label>
    );
  };

  return (
    <div className="px-4 pb-4">
      <h3 className="label mb-1">Contact d’urgence</h3>
      {draft ? (
        <div className="space-y-3 pt-1">
          <div className="grid sm:grid-cols-2 gap-3">
            {field('firstName', 'Prénom')}
            {field('lastName', 'Nom')}
            {field('cellphone', 'Portable', 'tel', '06 12 34 56 78')}
            {field('phone', 'Téléphone', 'tel', '01 23 45 67 89')}
          </div>
          {field('link', 'Lien avec vous', 'text', 'Conjoint, parent, ami…')}
          {error && (
            <p id={errorId} role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void save()} disabled={saving} className="btn btn-primary">
              {saving ? 'Enregistrement…' : 'Enregistrer sur VPDive'}
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setError(null);
                setNoPhone(false);
              }}
              disabled={saving}
              className="btn btn-quiet"
            >
              Annuler
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3 py-2">
          <div className="min-w-0">
            {contact === undefined ? (
              <span className="text-muted">Chargement…</span>
            ) : contact === null ? (
              <p role="alert" className="text-danger">
                Contact d’urgence illisible,{' '}
                <button
                  type="button"
                  onClick={() => {
                    setContact(undefined);
                    setAttempt((n) => n + 1);
                  }}
                  className="font-semibold underline underline-offset-2"
                >
                  réessayer
                </button>
              </p>
            ) : filled ? (
              <>
                <p className="text-ink">
                  {[contact!.firstName, contact!.lastName].filter(Boolean).join(' ') || 'Contact'}
                  {contact!.link && <span className="text-muted"> · {contact!.link}</span>}
                </p>
                <p className="text-sm space-x-3">
                  {[contact!.cellphone, contact!.phone].filter(Boolean).map((n) => (
                    <a key={n} href={telHref(n)} className="text-brand underline underline-offset-2">
                      {n}
                    </a>
                  ))}
                </p>
              </>
            ) : (
              <span className="text-muted">Non renseigné.</span>
            )}
            {saved && <p className="text-sm text-ok mt-1">Enregistré sur VPDive.</p>}
          </div>
          {/* Modifiable seulement une fois le contact lu : sinon l'enregistrement effacerait l'existant. */}
          {contact && (
            <button
              type="button"
              onClick={() => {
                setDraft(contact);
                setError(null);
                setSaved(false);
              }}
              className="btn btn-quiet sm:h-9 text-sm"
            >
              {filled ? 'Modifier' : 'Ajouter'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
