import { useEffect, useId, useState, type FormEvent } from 'react';
import { Lightbulb } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { communityApi, type GroupInput, type WorkGroup } from '../../services/communityApi';
import { messaging } from '../../services/messaging';
import { message } from '../../lib/errors';
import { allThemes, type ThemeId } from '../../lib/themes';

/**
 * Créer ou modifier un projet : thème, nom, description. Un admin peut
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
      if (group) onSaved(await communityApi.group({ op: 'update', id: group.id, group: input }), group.id);
      else {
        const r = await communityApi.createGroup(input);
        onSaved(r.groups, r.id);
      }
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  // La section déjà reliée reste proposée même si l'admin n'en fait pas partie.
  const options = sections && section && !sections.some((s) => s.token === section.token) ? [section, ...sections] : (sections ?? []);
  const label = 'block text-sm font-semibold text-ink mb-1.5';

  return (
    <Dialog label="projet-form" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]" layer="z-[60]">
      <DialogHeader titleId={titleId} icon={<Lightbulb className="w-6 h-6 text-brand shrink-0" />} title={group ? 'Modifier le projet' : 'Nouveau projet'} onClose={onClose} closeDisabled={busy} />
      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
        <fieldset>
          <legend className={label}>Thème</legend>
          <div className="flex flex-wrap gap-2">
            {allThemes().map((t) => {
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
