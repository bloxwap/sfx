'use client';

import { RootProvider } from 'fumadocs-ui/provider/next';
import { lazy, useEffect, type ReactNode } from 'react';
import { SoundProvider } from '@bloxwap/sfx/react';

const StaticSearch = lazy(() => import('./search'));
const theme = { enabled: false } as const;
const search = { SearchDialog: StaticSearch, preload: false } as const;

export function Provider({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.docsHydrated = 'true';
    return () => { delete document.documentElement.dataset.docsHydrated; };
  }, []);
  return <SoundProvider unlockOnInteraction={false}><RootProvider theme={theme} search={search}>{children}</RootProvider></SoundProvider>;
}
