import defaults from 'fumadocs-ui/mdx';
import type { ComponentProps } from 'react';
import type { MDXComponents } from 'mdx/types';
import { SoundButton } from '@/components/sound-button';
import { Callout } from '@/components/callout';

function Table(props: ComponentProps<'table'>) {
  return <div className="docs-table-scroll prose-no-margin" role="region" aria-label="Scrollable table" tabIndex={0}>
    <table {...props} />
  </div>;
}

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return { ...defaults, table: Table, Callout, SoundButton, ...components };
}
export const useMDXComponents = getMDXComponents;
