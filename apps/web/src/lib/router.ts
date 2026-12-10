import { useCallback, useEffect, useState } from 'react';
import type { AppMode } from '../types/contracts.js';

export function parseModeFromPath(pathname: string): AppMode {
  if (pathname === '/live' || pathname.startsWith('/live/')) {
    return 'live';
  }
  return 'demo';
}

export function useAppRoute(): {
  mode: AppMode;
  navigateMode: (nextMode: AppMode) => void;
} {
  const [mode, setMode] = useState<AppMode>(() => {
    if (typeof window === 'undefined') return 'demo';
    const path = window.location.pathname;
    if (path === '/' || path === '') {
      window.history.replaceState(null, '', '/demo');
      return 'demo';
    }
    return parseModeFromPath(path);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setMode(parseModeFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const navigateMode = useCallback((nextMode: AppMode) => {
    if (typeof window !== 'undefined') {
      const target = nextMode === 'live' ? '/live' : '/demo';
      if (window.location.pathname !== target) {
        window.history.pushState(null, '', target);
      }
    }
    setMode(nextMode);
  }, []);

  return { mode, navigateMode };
}
