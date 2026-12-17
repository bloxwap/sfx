'use client';

import { useRef } from 'react';
import { useDocsSearch, type SearchClient } from 'fumadocs-core/search/client';
import {
  SearchDialog, SearchDialogClose, SearchDialogContent, SearchDialogHeader,
  SearchDialogIcon, SearchDialogInput, SearchDialogList, SearchDialogOverlay,
  type SharedProps,
} from 'fumadocs-ui/components/dialog/search';
import { Alert } from '@bloxwap/hig/react/status';
import { assetUrl } from '@/lib/site';

let engine: Promise<SearchClient> | undefined;
const client: SearchClient = {
  search(query) {
    engine ??= import('fumadocs-core/search/client/orama-static').then(({ staticClient }) =>
      staticClient({ from: assetUrl('/search.json') }));
    return engine.then(search => search.search(query));
  },
};

/** No-results state in HIG copy and geometry; the static index never needs a network retry. */
function NoResults() {
  return <div className="search-state" role="status">
    <strong>No matching pages</strong>
    <p>Try a sound name such as <code>success</code>, an API such as <code>bind</code>, or browse the <a className="hig-link" href={assetUrl('/sitemap.xml')}>sitemap</a>.</p>
  </div>;
}

export default function StaticSearch(props: SharedProps) {
  const openerRef = useRef<HTMLElement | null>(null);
  const { search, setSearch, query } = useDocsSearch({ client });
  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay className="search-overlay" />
      <SearchDialogContent
        className="search-dialog"
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          if (openerRef.current?.isConnected) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <SearchDialogHeader className="search-header">
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search documentation" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <span className="hig-sr-only" role="status">{query.isLoading ? 'Searching documentation…' : ''}</span>
        {query.error
          ? <div className="search-state">
            <Alert title="Search is unavailable" severity="error">
              <p>The search index could not be loaded. Use the sidebar, or open <a className="hig-link" href={assetUrl('/llms.txt')}>llms.txt</a> for a plain list of pages.</p>
            </Alert>
          </div>
          : <SearchDialogList className="search-results" items={query.data === 'empty' ? null : query.data} Empty={NoResults} />}
      </SearchDialogContent>
    </SearchDialog>
  );
}
