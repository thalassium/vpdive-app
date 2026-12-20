import { useEffect, useState } from 'react';
import { communityApi, type WorkGroup } from '../../services/communityApi';
import { themeOf } from '../../lib/themes';

/** Visuels déjà lus, par projet et version : la mosaïque ne les relit pas à chaque rendu. */
const cache = new Map<string, string>();

function useCover(group: WorkGroup): string | null {
  const key = group.cover ? `${group.id}:${group.cover}` : '';
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key || cache.has(key)) return;
    let live = true;
    communityApi.cover(group.id, group.cover ?? '').then(
      (url) => {
        cache.set(key, url);
        if (live) setLoaded({ key, url });
      },
      (e) => console.warn('Visuel non chargé :', e),
    );
    return () => {
      live = false;
    };
  }, [key, group.id, group.cover]);
  if (!key) return null;
  return cache.get(key) ?? (loaded?.key === key ? loaded.url : null);
}

/** Le visuel d'un projet, ou à défaut la couleur et l'icône de son thème. */
export function ProjectCover({ group, className = '', iconClass = 'left-3 top-3 w-8 h-8' }: { group: WorkGroup; className?: string; iconClass?: string }) {
  const url = useCover(group);
  const theme = themeOf(group.themeId);
  const Icon = theme.icon;
  return (
    <div className={`overflow-hidden ${className}`} style={{ backgroundColor: theme.color }}>
      {url ? (
        <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <Icon aria-hidden className={`absolute text-white/75 ${iconClass}`} strokeWidth={1.75} />
      )}
    </div>
  );
}
