import { useCallback, useEffect, useState } from 'react';
import { appApi } from '../services/appApi';
import { todoCount } from '../lib/training';
import { ymd } from '../lib/dates';

/**
 * Ce que le menu Admin sait des fiches de suivi de formation : combien de
 * séances restent à remplir. Admins seulement (`ready` faux pour un membre).
 * Lu une fois le compte connu (`ready`), relu par `refreshTraining` à la
 * fermeture de l'écran. Sans réponse du serveur : rien à montrer, sans bruit.
 */
export function useTraining(ready: boolean, onSessionLost: (e: unknown) => boolean) {
  const [training, setTraining] = useState({ todo: 0 });

  const refreshTraining = useCallback(() => {
    appApi.fiches().then(
      (r) => {
        const today = ymd(new Date());
        setTraining({
          todo: r.fiches.reduce((n, f) => n + todoCount(f, today, r.admin ? undefined : r.me), 0),
        });
      },
      (e: unknown) => void onSessionLost(e),
    );
  }, [onSessionLost]);

  useEffect(() => {
    if (ready) refreshTraining();
  }, [ready, refreshTraining]);

  return { ...training, refreshTraining };
}
