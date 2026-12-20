import { useCallback, useEffect, useRef, useState } from 'react';
import type { Me } from './assets';

export function useAuthSession(setError: (message: string) => void) {
  const [me, setMe] = useState<Me | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dev, setDev] = useState(false);
  const errorRef = useRef(setError);
  errorRef.current = setError;
  const controllerRef = useRef<AbortController | null>(null);

  const checkSession = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;
    void fetch('/api/v1/me', { signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((identity: Me | null) => {
        if (!signal.aborted) setMe(identity);
      })
      .catch(() => {
        if (!signal.aborted) {
          setMe(null);
          errorRef.current('接続できません');
        }
      })
      .finally(() => {
        if (!signal.aborted) {
          if (controllerRef.current === controller)
            controllerRef.current = null;
          setAuthLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    fetch('/auth/config')
      .then((response) => response.json())
      .then((config) => setDev(config.development))
      .catch(() => errorRef.current('接続できません'));
    checkSession();
    return () => controllerRef.current?.abort();
  }, [checkSession]);

  return { me, setMe, authLoading, setAuthLoading, dev, checkSession };
}
