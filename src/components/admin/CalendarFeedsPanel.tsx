import { useEffect, useId, useState, type FormEvent } from 'react';
import { CalendarSync, Trash2 } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import { useConfirm } from '../../hooks/useConfirm';
import { communityApi, type FeedInfo } from '../../services/communityApi';
import { message } from '../../lib/errors';

const COLORS = ['#5b6b7f', '#2cb763', '#e07b39', '#8e5bd1', '#d14b6a', '#2a7fd4'];

/**
 * Admins : agendas importés dans l'agenda du club (Google Agenda, Outlook,
 * iCloud), par leur adresse iCal secrète. Le serveur garde l'adresse ; l'appli
 * n'en montre que le domaine.
 */
export function CalendarFeedsPanel({ onClose, onChanged, onSessionLost }: { onClose: () => void; onChanged: () => void; onSessionLost: (e: unknown) => boolean }) {
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  const [feeds, setFeeds] = useState<FeedInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState(COLORS[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    communityApi.feeds().then(
      (f) => live && setFeeds(f),
      (e) => live && !onSessionLost(e) && setLoadError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [onSessionLost, attempt]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setAdded(null);
    try {
      const r = await communityApi.addFeed(name, url, color);
      setFeeds(r.feeds);
      setAdded(`${name} : ${r.count} événement${r.count > 1 ? 's' : ''} trouvé${r.count > 1 ? 's' : ''}.`);
      setName('');
      setUrl('');
      onChanged();
    } catch (err) {
      if (!onSessionLost(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: FeedInfo) => {
    if (!(await confirm({ title: `Retirer « ${f.name} » ?`, message: 'Ses événements disparaissent de l’agenda du club.', confirmLabel: 'Retirer', danger: true }))) return;
    try {
      setFeeds(await communityApi.removeFeed(f.id));
      onChanged();
    } catch (err) {
      if (!onSessionLost(err)) setError(message(err));
    }
  };

  const label = 'block text-sm font-semibold text-ink mb-1.5';
  return (
    <Dialog label="agendas" onClose={onClose} canClose={() => !busy} titleId={titleId} className="sm:max-w-xl h-dvh sm:h-auto sm:max-h-[92vh]">
      <DialogHeader titleId={titleId} icon={<CalendarSync className="w-6 h-6 text-brand shrink-0" />} title="Agendas importés" onClose={onClose} closeDisabled={busy} />
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
        {loadError ? (
          <Failure text={loadError} onRetry={() => (setLoadError(null), setAttempt((n) => n + 1))} />
        ) : !feeds ? (
          <GabianLoader className="py-6" />
        ) : (
          feeds.length > 0 && (
            <ul className="card divide-y divide-line overflow-hidden">
              {feeds.map((f) => (
                <li key={f.id} className="px-4 py-3 flex items-center gap-3">
                  <span aria-hidden className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: f.color }} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-ink truncate">{f.name}</span>
                    <span className="block text-sm text-muted truncate">
                      {f.host} · ajouté par {f.by}
                    </span>
                  </span>
                  <button type="button" onClick={() => void remove(f)} aria-label={`Retirer ${f.name}`} title="Retirer" className="icon-btn hover:text-danger">
                    <Trash2 className="w-5 h-5" />
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        <form onSubmit={add} className="space-y-4">
          <h3 className="text-lg font-semibold text-brand">Ajouter un agenda</h3>
          <div>
            <label htmlFor={`${titleId}-n`} className={label}>
              Nom
            </label>
            <input id={`${titleId}-n`} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className="field w-full" />
          </div>
          <div>
            <label htmlFor={`${titleId}-u`} className={label}>
              Adresse iCal
            </label>
            <input
              id={`${titleId}-u`}
              required
              type="url"
              inputMode="url"
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="field w-full"
            />
            <p className="mt-1.5 text-sm text-muted">Google Agenda : Paramètres de l’agenda › Intégrer l’agenda › Adresse secrète au format iCal.</p>
          </div>
          <fieldset>
            <legend className={label}>Couleur</legend>
            <div className="flex gap-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Couleur ${c}`}
                  aria-pressed={color === c}
                  className={`w-9 h-9 rounded-full ${color === c ? 'ring-2 ring-offset-2 ring-brand ring-offset-surface' : ''}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
              {error}
            </p>
          )}
          {added && (
            <p role="status" className="p-3 rounded-xl bg-ok-soft text-ok text-sm">
              {added}
            </p>
          )}
          <div className="flex justify-end pb-[env(safe-area-inset-bottom)]">
            <button type="submit" disabled={busy} className="btn btn-primary">
              {busy ? 'Lecture de l’agenda…' : 'Ajouter'}
            </button>
          </div>
        </form>
      </div>
      {confirmDialog}
    </Dialog>
  );
}
