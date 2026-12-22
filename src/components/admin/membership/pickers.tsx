import { useState } from 'react';
import { Search, UserX } from 'lucide-react';
import { Avatar } from '../../Avatar';
import { MemberSearch } from '../../dp/MemberSearch';
import { sameName, type VpMember } from '../../../lib/membership';
import { MemberSheetButton } from '../../member/MemberLink';
import type { Row } from './shared';

/**
 * Relier une personne à son compte VPDive : les comptes proposés, un autre
 * cherché à la main, ou aucun. Un mineur sans fiche se rattache au compte d'un
 * parent (payeur HelloAsso, même nom). `waiting` : personne ne lui ressemble, il
 * n'y a qu'à chercher.
 */
export function LinkPicker({ row, waiting, onChoose }: { row: Row; waiting?: boolean; onChoose: (uct: string, relation?: 'parent') => void }) {
  const { p, match, family, pending } = row;
  const [searching, setSearching] = useState<'self' | 'parent' | null>(null);
  if (searching) {
    return (
      <div className="max-w-md space-y-2">
        <MemberSearch onPick={(m) => onChoose(m.id, searching === 'parent' ? 'parent' : undefined)} />
        <button type="button" onClick={() => setSearching(null)} className="btn btn-quiet sm:h-9 text-sm">
          Annuler
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {match.obsolete && <p className="basis-full text-warn">{match.obsolete}</p>}
      {pending && <span className="text-muted">Lecture des fiches…</span>}
      {match.candidates.map((m) => (
        <Candidate key={m.id} member={m} action="C’est lui" onPick={() => onChoose(m.id)} />
      ))}
      {family.map((m) => (
        <Candidate key={m.id} member={m} note={p.payerName && sameName(p.payerName, m.name) ? 'a payé l’adhésion' : 'même nom'} action="C’est son parent" onPick={() => onChoose(m.id, 'parent')} />
      ))}
      <button type="button" onClick={() => setSearching('self')} className="btn btn-quiet sm:h-9 text-sm">
        <Search className="w-4 h-4" /> Chercher
      </button>
      {(family.length > 0 || waiting) && (
        <button type="button" onClick={() => setSearching('parent')} className="btn btn-quiet sm:h-9 text-sm">
          <Search className="w-4 h-4" /> {family.length ? 'Autre parent' : 'Parent'}
        </button>
      )}
      {!waiting && (
        <button type="button" onClick={() => onChoose('none')} className="btn btn-quiet sm:h-9 text-sm">
          <UserX className="w-4 h-4" /> Pas dans VPDive
        </button>
      )}
    </div>
  );
}

/** Un compte proposé ; sa fiche, pour trancher entre homonymes, à côté du bouton et pas dedans. */
function Candidate({ member: m, note, action, onPick }: { member: VpMember; note?: string; action: string; onPick: () => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={onPick} className="flex items-center gap-2 px-2 py-1 rounded-lg border border-field-border hover:bg-tint text-left">
        <Avatar name={m.name} picture={m.picture} size="sm" />
        <span className="leading-tight">
          <span className="block text-ink">{m.name}</span>
          {note && <span className="block text-xs text-muted">{note}</span>}
        </span>
        <span className="text-brand font-medium">{action}</span>
      </button>
      <MemberSheetButton member={{ uct: m.id, name: m.name, picture: m.picture }} />
    </span>
  );
}
