import { useEffect, useState } from 'react';
import { communityApi } from '../../services/communityApi';
import { themeOf, type ThemeId } from '../../lib/themes';

/** Visuels déjà lus, par thème et version : la mosaïque ne les relit pas à chaque rendu. */
const cache = new Map<string, string>();

function useCover(theme: ThemeId, version: string | null): string | null {
  const key = version ? `${theme}:${version}` : '';
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key || !version || cache.has(key)) return;
    let live = true;
    communityApi.cover(theme, version).then(
      (url) => {
        cache.set(key, url);
        if (live) setLoaded({ key, url });
      },
      (e) => console.warn('Visuel non chargé :', e),
    );
    return () => {
      live = false;
    };
  }, [key, theme, version]);
  if (!key) return null;
  return cache.get(key) ?? (loaded?.key === key ? loaded.url : null);
}

/** Le visuel d'un thème, ou à défaut sa couleur, en lueur sur le verre, et son icône. `image` : un visuel pas encore enregistré. */
export function ThemeCover({
  theme,
  cover,
  image,
  className = '',
  iconClass = 'left-3 top-3 w-8 h-8',
}: {
  theme: ThemeId;
  cover: string | null;
  image?: string | null;
  className?: string;
  iconClass?: string;
}) {
  const saved = useCover(theme, image === undefined ? cover : null);
  const url = image === undefined ? saved : image;
  const t = themeOf(theme);
  const Icon = t.icon;
  return (
    <div className={`overflow-hidden ${className}`} style={{ background: `radial-gradient(130% 100% at 15% 0%, ${t.color}e6, ${t.color}59 60%, transparent), rgb(255 255 255 / 0.12)` }}>
      {url ? <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" /> : <Icon aria-hidden className={`absolute text-white/75 ${iconClass}`} strokeWidth={1.75} />}
    </div>
  );
}
