import { useCallback, useEffect, useState } from 'react';
import { isSessionLost } from '../../services/vpdive';
import { appApi, type RegistrationRequest } from '../../services/appApi';
import { message } from '../../lib/errors';

/** Les demandes d'inscription, lues à l'ouverture : partagé par Gestion des adhésions et Gestion des membres. */
export function useRegistrationRequests() {
  const [requests, setRequests] = useState<RegistrationRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetchRequests = useCallback(() => {
    appApi.registrationRequests().then(setRequests, (e) => isSessionLost(e) || setError(message(e)));
  }, []);
  useEffect(fetchRequests, [fetchRequests]);
  /** « Réessayer » : la liste repasse en lecture, puis est relue. */
  const reload = () => {
    setError(null);
    setRequests(null);
    fetchRequests();
  };
  return { requests, error, reload, setRequests };
}
