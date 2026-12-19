import { Check, ChevronRight, MessageCircle, Plus } from 'lucide-react';
import { Page, PageHeader } from '../Page';
import { Avatar } from '../Avatar';
import { EmptyCard, Failure } from '../Feedback';
import { GabianLoader } from '../Gabian';
import type { Person, WorkGroup } from '../../services/communityApi';

/**
 * Onglet Engagement : les groupes de travail du club (environnement, formation,
 * vie du club…). Les admins les créent ; chacun les rejoint, y propose des
 * événements et échange dans leur discussion.
 */
export function EngagementView({
  groups,
  error,
  me,
  admin,
  onRetry,
  onOpen,
  onCreate,
}: {
  groups: WorkGroup[] | null;
  error: string | null;
  me: Person;
  admin: boolean;
  onRetry: () => void;
  onOpen: (g: WorkGroup) => void;
  onCreate: () => void;
}) {
  const createButton = admin && (
    <button type="button" onClick={onCreate} aria-label="Nouveau groupe" title="Nouveau groupe" className="icon-btn-ring bg-fill text-on-fill border-fill hover:bg-fill-hover">
      <Plus className="w-6 h-6" />
    </button>
  );
  const mine = (g: WorkGroup) => g.members.some((m) => m.uct === me.uct);
  // Mes groupes d'abord, puis les autres ; chacun par ordre alphabétique (déjà trié par le serveur).
  const sorted = groups ? [...groups.filter(mine), ...groups.filter((g) => !mine(g))] : null;

  return (
    <Page width="medium">
      <PageHeader title="Engagement" end={createButton || undefined} />
      <div className="mt-5">
        {error && !groups ? (
          <Failure text={error} onRetry={onRetry} />
        ) : !sorted ? (
          <GabianLoader className="py-16" />
        ) : sorted.length === 0 ? (
          <EmptyCard
            title="Aucun groupe de travail pour l’instant."
            action={
              admin && (
                <button type="button" onClick={onCreate} className="btn btn-primary">
                  <Plus className="w-4 h-4" /> Créer un groupe
                </button>
              )
            }
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {sorted.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => onOpen(g)}
                  className={`card relative w-full h-full text-left p-4 sm:p-5 flex flex-col gap-3 overflow-hidden transition-colors hover:border-field-border`}
                >
                  {mine(g) && <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-ok" />}
                  <span className="flex items-start gap-3">
                    <span className="flex-1 min-w-0">
                      <span className="block text-lg font-bold text-ink leading-snug">{g.name}</span>
                      {g.description && <span className="mt-1 block text-[0.9375rem] text-muted line-clamp-2">{g.description}</span>}
                    </span>
                    <ChevronRight className="w-5 h-5 mt-1 text-muted shrink-0" />
                  </span>
                  <span className="mt-auto flex items-center gap-3">
                    <span className="flex -space-x-2">
                      {g.members.slice(0, 4).map((p) => (
                        <Avatar key={p.uct} name={p.name} size="sm" className="ring-2 ring-surface" />
                      ))}
                    </span>
                    <span className="text-sm text-muted">
                      {g.members.length} membre{g.members.length > 1 ? 's' : ''}
                    </span>
                    <span className="ml-auto flex items-center gap-2">
                      {g.section && <MessageCircle aria-label="Discussion VPDive" className="w-4 h-4 text-muted" />}
                      {mine(g) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft text-ok px-2.5 py-1 text-sm font-semibold">
                          <Check className="w-4 h-4" strokeWidth={2.5} /> Membre
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
