import { useEffect, useId, useState, type FormEvent } from 'react';
import { Users } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { communityApi, type GroupInput, type WorkGroup } from '../../services/communityApi';
import { messaging } from '../../services/messaging';
import { message } from '../../lib/errors';

/**
 * Admins : créer ou modifier un groupe de travail. La discussion du groupe est
 * une section VPDive (créée dans VPDive) : on choisit ici celle qui lui sert.
 */
export function GroupForm({ group, onClose, onSaved }: { group: WorkGroup | null; onClose: () => void; onSaved: (groups: WorkGroup[]) => void }) {
  const titleId = useId();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [section, setSection] = useState<GroupInput['section']>(group?.section ?? null);
  const [sections, setSections] = useState<{ token: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    messaging.sections().then(
      (s) => live && setSections(s),
      () => live && setSections([]),
    );
    return () => {
      live = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: GroupInput = { name, description, section };
    try {
      onSaved(group ? await communityApi.group({ op: 'update', id: group.id, group: input }) : await communityApi.group({ op: 'create', group: input }));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  // La section déjà reliée reste proposée même si l'admin n'en fait pas partie.
  const options = sections && section && !sections.some((s) => s.token === section.token) ? [section, ...sections] : (sections ?? []);
  const label = 'block text-sm font-semibold text-ink mb-1.5';

  return (
    <Dialog label="groupe-form" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-lg h-dvh sm:h-auto sm:max-h-[92vh]" layer="z-[60]">
      <DialogHeader titleId={titleId} icon={<Users className="w-6 h-6 text-brand shrink-0" />} title={group ? 'Modifier le groupe' : 'Nouveau groupe'} onClose={onClose} closeDisabled={busy} />
      <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-4">
        <div>
          <label htmlFor={`${titleId}-n`} className={label}>
            Nom
          </label>
          <input id={`${titleId}-n`} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="field w-full" autoFocus />
        </div>
        <div>
          <label htmlFor={`${titleId}-d`} className={label}>
            Description
          </label>
          <textarea id={`${titleId}-d`} rows={5} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className="field w-full h-auto py-2.5 leading-relaxed" />
        </div>
        <div>
          <label htmlFor={`${titleId}-s`} className={label}>
            Discussion (section VPDive)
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
          <p className="mt-1.5 text-sm text-muted">Les sections se créent dans VPDive ; la liste montre celles dont vous faites partie.</p>
        </div>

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
            {group ? 'Enregistrer' : 'Créer le groupe'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
