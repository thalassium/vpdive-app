import { useEffect, useId, useState } from 'react';
import { Copy, Link2, RefreshCw } from 'lucide-react';
import { Dialog, DialogHeader } from '../Dialog';
import { GabianLoader } from '../Gabian';
import { useConfirm } from '../../hooks/useConfirm';
import { communityApi, icalUrl } from '../../services/communityApi';
import { message } from '../../lib/errors';

/**
 * Abonnement à « Mes événements » depuis Google Agenda ou l'iPhone : une adresse
 * .ics personnelle et secrète, relue par l'agenda du téléphone toutes les quelques heures.
 */
export function SubscribeDialog({ onClose, onSessionLost }: { onClose: () => void; onSessionLost: (e: unknown) => boolean }) {
  const titleId = useId();
  const { confirm, confirmDialog } = useConfirm();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    communityApi.icalToken().then(
      (t) => live && setToken(t),
      (e) => live && !onSessionLost(e) && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [onSessionLost]);

  const url = token ? icalUrl(token) : '';
  const webcal = url.replace(/^https?:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      await confirm({ title: 'Copiez l’adresse', text: url, cancelLabel: null, confirmLabel: 'Fermer' });
    }
  };

  const reset = async () => {
    const ok = await confirm({
      title: 'Remplacer le lien ?',
      message: 'Les agendas abonnés à l’ancien lien ne recevront plus vos événements : il faudra vous réabonner.',
      confirmLabel: 'Remplacer',
      danger: true,
    });
    if (!ok) return;
    try {
      setToken(await communityApi.resetIcal());
    } catch (e) {
      if (!onSessionLost(e)) setError(message(e));
    }
  };

  return (
    <Dialog label="abonnement" onClose={onClose} titleId={titleId} className="sm:max-w-md h-auto max-h-[92vh] mt-auto sm:mt-0 rounded-t-2xl">
      <DialogHeader titleId={titleId} icon={<Link2 className="w-6 h-6 text-brand shrink-0" />} title="Mes événements dans mon agenda" onClose={onClose} />
      <div className="px-5 sm:px-6 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3">
        {error ? (
          <p role="alert" className="p-3 rounded-xl bg-danger-soft text-danger text-sm">
            {error}
          </p>
        ) : !token ? (
          <GabianLoader className="py-6" />
        ) : (
          <>
            <a href={google} target="_blank" rel="noreferrer" className="btn btn-primary w-full">
              Google Agenda
            </a>
            <a href={webcal} className="btn btn-quiet w-full">
              iPhone, iPad, Mac
            </a>
            <button type="button" onClick={() => void copy()} className="btn btn-quiet w-full">
              <Copy className="w-4 h-4" /> {copied ? 'Adresse copiée' : 'Copier l’adresse'}
            </button>
            <p className="text-sm text-muted pt-1">Ce lien est personnel. Votre agenda le relit toutes les quelques heures.</p>
            <button type="button" onClick={() => void reset()} className="text-sm font-semibold text-brand inline-flex items-center gap-1.5 hover:underline">
              <RefreshCw className="w-4 h-4" /> Remplacer le lien
            </button>
          </>
        )}
      </div>
      {confirmDialog}
    </Dialog>
  );
}
