import { useState } from 'react';
import { UserX } from 'lucide-react';
import { Avatar } from '../../Avatar';
import { MemberSearch } from '../../dp/MemberSearch';
import { frDate } from '../../../lib/dates';
import { sameName, type CaseCheck, type Match, type VpMember } from '../../../lib/membership';
import { MemberSheetButton } from '../../member/MemberLink';

/* Les gestes du rapprochement : choisir le membre VPDive, rattacher un mineur à un parent, accepter un écart. */

/** Mineur sans fiche : les comptes possibles d'un parent (payeur HelloAsso, même nom), ou un autre compte. */
export function FamilyPicker({ family, payer, onPick }: { family: VpMember[]; payer?: string; onPick: (uct: string) => void }) {
  const [searching, setSearching] = useState(false);
  if (searching) {
    return (
      <div className="space-y-2">
        <MemberSearch onPick={(m) => onPick(m.id)} />
        <button type="button" onClick={() => setSearching(false)} className="btn btn-quiet sm:h-8 text-sm">
          Annuler
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5 text-sm">
      {family.map((m) => (
        // La fiche du candidat à côté du bouton « Associer », pas dedans.
        <div key={m.id} className="flex items-center gap-1">
          <button type="button" onClick={() => onPick(m.id)} className="flex-1 min-w-0 flex items-center gap-2 px-2 py-2 sm:py-1 rounded-lg border border-field-border hover:bg-tint text-left">
            <Avatar name={m.name} picture={m.picture} size="sm" />
            <span className="flex-1 min-w-0 leading-tight">
              <span className="block text-ink break-words">{m.name}</span>
              {payer && sameName(payer, m.name) && <span className="block text-xs text-muted">a payé l’adhésion</span>}
            </span>
            <span className="text-brand font-medium shrink-0">Associer</span>
          </button>
          <MemberSheetButton member={{ uct: m.id, name: m.name, picture: m.picture }} />
        </div>
      ))}
      <button type="button" onClick={() => setSearching(true)} className="max-sm:min-h-11 underline text-muted hover:text-brand">
        Autre compte
      </button>
    </div>
  );
}

/**
 * Écart accepté : l'admin l'a regardé et le laisse tel quel, pour la saison.
 * Qui, quand, et un commentaire facultatif ; partagé entre admins.
 */
export function AcceptBox({ check, onSave }: { check?: CaseCheck; onSave: (checked: boolean | undefined, comment: string) => void }) {
  const [comment, setComment] = useState(check?.comment ?? '');
  // Commentaire changé ailleurs (autre admin, enregistrement) : le champ le reprend, pendant le rendu.
  const [shown, setShown] = useState(check?.comment);
  if (check?.comment !== shown) {
    setShown(check?.comment);
    setComment(check?.comment ?? '');
  }
  return (
    <div className="min-w-0 space-y-1.5">
      <label className="inline-flex items-center gap-2 max-sm:min-h-11 cursor-pointer text-sm font-medium text-ink">
        <input type="checkbox" checked={!!check} onChange={(e) => onSave(e.target.checked, comment)} className="w-5 h-5 accent-[var(--fill)]" />
        Écart accepté
      </label>
      {check && (
        <>
          <p className="text-xs text-muted">
            par {check.by} le {frDate(check.at)}
          </p>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onBlur={() => comment !== check.comment && onSave(undefined, comment)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            placeholder="Commentaire (facultatif)"
            aria-label="Commentaire de l’écart accepté"
            className="field sm:h-8 w-full text-sm"
          />
        </>
      )}
    </div>
  );
}

/** Arbitrage : le membre VPDive sûr, à choisir parmi les homonymes, ou introuvable (recherche à la main). */
export function VpdiveCell({ match, pending, onChoose }: { match: Match; pending: boolean; onChoose: (uct: string | null) => void }) {
  const [searching, setSearching] = useState(false);
  if (searching) {
    return (
      <div className="space-y-2">
        <MemberSearch onPick={(m) => onChoose(m.id)} />
        <button type="button" onClick={() => setSearching(false)} className="btn btn-quiet sm:h-8 text-sm">
          Annuler
        </button>
      </div>
    );
  }
  if (match.status === 'sure' && match.member) {
    const m = match.member;
    const fromChoice = match.why.startsWith('choisi');
    return (
      <div className="flex items-start gap-2 min-w-0">
        <Avatar name={m.name} picture={m.picture} size="sm" className="shrink-0" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium text-ink truncate">{m.name}</p>
          <p className="text-muted">
            {match.why}
            {fromChoice && (
              <button type="button" onClick={() => onChoose(null)} className="ml-1.5 underline hover:text-brand">
                changer
              </button>
            )}
          </p>
        </div>
        <MemberSheetButton member={{ uct: m.id, name: m.name, picture: m.picture }} className="-mt-1" />
      </div>
    );
  }
  if (match.status === 'confirm') {
    return (
      <div className="space-y-1.5 text-sm">
        {match.obsolete && <p className="text-warn">{match.obsolete}</p>}
        <p className="text-warn font-medium">{pending ? 'Lecture des fiches…' : 'À confirmer'}</p>
        {match.candidates.map((m) => (
          // La fiche du candidat, pour trancher entre homonymes : à côté de « C'est lui », pas dedans.
          <div key={m.id} className="flex items-center gap-1">
            <button type="button" onClick={() => onChoose(m.id)} className="flex-1 min-w-0 flex items-center gap-2 px-2 py-2 sm:py-1 rounded-lg border border-field-border hover:bg-tint text-left">
              <Avatar name={m.name} picture={m.picture} size="sm" />
              <span className="flex-1 min-w-0 truncate text-ink">{m.name}</span>
              <span className="text-brand font-medium shrink-0">C’est lui</span>
            </button>
            <MemberSheetButton member={{ uct: m.id, name: m.name, picture: m.picture }} />
          </div>
        ))}
        <div className="flex flex-wrap gap-x-3">
          <button type="button" onClick={() => setSearching(true)} className="max-sm:min-h-11 underline text-muted hover:text-brand">
            Autre membre
          </button>
          <button type="button" onClick={() => onChoose('none')} className="max-sm:min-h-11 underline text-muted hover:text-brand">
            Pas dans VPDive
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="text-sm space-y-1">
      {match.obsolete && <p className="text-warn">{match.obsolete}</p>}
      <p className="text-muted inline-flex items-center gap-1.5">
        <UserX className="w-4 h-4" /> {match.why || 'Aucun membre à ce nom'}
      </p>
      <div className="flex flex-wrap gap-x-3">
        <button type="button" onClick={() => setSearching(true)} className="max-sm:min-h-11 underline text-muted hover:text-brand">
          Chercher dans VPDive
        </button>
        {(match.why || match.obsolete) && (
          <button type="button" onClick={() => onChoose(null)} className="max-sm:min-h-11 underline text-muted hover:text-brand">
            annuler
          </button>
        )}
      </div>
    </div>
  );
}
