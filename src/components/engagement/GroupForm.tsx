import { useEffect, useId, useState, type FormEvent } from 'react';
import { ImagePlus, Lightbulb, X } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { communityApi, type GroupInput, type WorkGroup } from '../../services/communityApi';
import { messaging } from '../../services/messaging';
import { message } from '../../lib/errors';
import { shrinkImage } from '../../lib/coverImage';
import { THEMES, type ThemeId } from '../../lib/themes';
import { ProjectCover } from './ProjectCover';

/**
 * Créer ou modifier un projet : thème, nom, description, visuel. Un admin peut
 * aussi lui relier une section VPDive.
 */
export function GroupForm({
  group,
  theme,
  admin,
  onClose,
  onSaved,
}: {
  group: WorkGroup | null;
  /** Thème proposé pour un nouveau projet. */
  theme?: ThemeId | null;
  admin: boolean;
  onClose: () => void;
  onSaved: (groups: WorkGroup[], id: string) => void;
}) {
  const titleId = useId();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [themeId, setThemeId] = useState<ThemeId | null>(group?.themeId ?? theme ?? null);
  const [section, setSection] = useState<GroupInput['section']>(group?.section ?? null);
  const [sections, setSections] = useState<{ token: string; name: string }[] | null>(null);
  /** Nouveau visuel (data URL), null : retiré, undefined : inchangé. */
  const [image, setImage] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!admin) return;
    let live = true;
    messaging.sections().then(
      (s) => live && setSections(s),
      () => live && setSections([]),
    );
    return () => {
      live = false;
    };
  }, [admin]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setImage(await shrinkImage(file));
    } catch (e) {
      setError(message(e));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!themeId) {
      setError('Choisissez un thème.');
      return;
    }
    setBusy(true);
    setError(null);
    const input: GroupInput = { name, description, themeId, section };
    try {
      let groups: WorkGroup[];
      let id: string;
      if (group) {
        groups = await communityApi.group({ op: 'update', id: group.id, group: input });
        id = group.id;
      } else {
        const r = await communityApi.createGroup(input);
        groups = r.groups;
        id = r.id;
      }
      if (image !== undefined) groups = await communityApi.setCover(id, image);
      onSaved(groups, id);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  // La section déjà reliée reste proposée même si l'admin n'en fait pas partie.
  const options = sections && section && !sections.some((s) => s.token === section.token) ? [section, ...sections] : (sections ?? []);
  const label = 'block text-sm font-semibold text-ink mb-1.5';
  const hasCover = image !== undefined ? image !== null : !!group?.cover;

  return (
    <Dialog label="projet-form" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]" layer="z-[60]">
      <DialogHeader titleId={titleId} icon={<Lightbulb className="w-6 h-6 text-brand shrink-0" />} title={group ? 'Modifier le projet' : 'Nouveau projet'} onClose={onClose} closeDisabled={busy} />
      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
        <fieldset>
          <legend className={label}>Thème</legend>
          <div className="flex flex-wrap gap-2">
            {THEMES.map((t) => {
              const on = themeId === t.id;
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setThemeId(t.id)}
                  aria-pressed={on}
                  className="h-10 px-3.5 rounded-full border inline-flex items-center gap-2 text-[0.9375rem] font-semibold"
                  style={on ? { backgroundColor: t.color, borderColor: t.color, color: '#fff' } : { borderColor: `${t.color}66`, color: t.color }}
                >
                  <Icon aria-hidden className="w-4 h-4" />
                  {t.name}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label htmlFor={`${titleId}-n`} className={label}>
            Nom
          </label>
          <input id={`${titleId}-n`} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="field w-full" />
        </div>
        <div>
          <label htmlFor={`${titleId}-d`} className={label}>
            Description
          </label>
          <textarea id={`${titleId}-d`} rows={4} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className="field w-full h-auto py-2.5 leading-relaxed" />
        </div>

        <div>
          <span className={label}>Visuel</span>
          <div className="relative h-40 rounded-2xl overflow-hidden">
            {image ? (
              <img src={image} alt="" className="absolute inset-0 w-full h-full object-cover" />
            ) : (
              <ProjectCover
                group={{ ...(group ?? { id: 'nouveau', name, description, section: null, members: [], by: '', at: '' }), themeId, cover: image === null ? null : group?.cover }}
                className="absolute inset-0"
                iconClass="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16"
              />
            )}
            <label className="absolute bottom-2 left-2 btn btn-quiet bg-surface/90 sm:h-10 cursor-pointer">
              <ImagePlus className="w-4 h-4" /> {hasCover ? 'Changer' : 'Ajouter une photo'}
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
            {hasCover && (
              <button type="button" onClick={() => setImage(null)} aria-label="Retirer le visuel" className="absolute top-2 right-2 icon-btn bg-surface/90">
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {admin && (
          <div>
            <label htmlFor={`${titleId}-s`} className={label}>
              Section VPDive
            </label>
            <select
              id={`${titleId}-s`}
              value={section?.token ?? ''}
              disabled={sections === null}
              onChange={(e) => setSection(options.find((s) => s.token === e.target.value) ?? null)}
              className="field w-full"
            >
              <option value="">{sections === null ? 'Chargement…' : 'Aucune'}</option>
              {options.map((s) => (
                <option key={s.token} value={s.token}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {error && (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-1 pb-[env(safe-area-inset-bottom)]">
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-quiet">
            Annuler
          </button>
          <button type="submit" disabled={busy} className="btn btn-primary">
            {group ? 'Enregistrer' : 'Lancer le projet'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
