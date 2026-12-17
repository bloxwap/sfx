import { sounds } from '@bloxwap/sfx';
import type { Metadata } from 'next';
import { basePath, siteUrl } from './site';

export const siteName = 'Bloxwap SFX';
export const homeTitle = `${siteName} — Interface sounds, synthesized live`;
export const socialImageSize = { width: 1200, height: 630 };
export const homeSocial = {
  title: siteName,
  description: `${sounds.length} interaction sounds synthesized with Web Audio. No audio files, no runtime dependencies.`,
};

/** Explicit PNG paths work on GitHub Pages without a running image service. */
export function socialImageSegments(slugs?: string[]): string[] {
  if (!slugs) return ['home.png'];
  return ['docs', ...slugs.slice(0, -1), `${slugs.at(-1) ?? 'index'}.png`];
}

export function socialImagePath(slugs?: string[]): string {
  return `/og/${socialImageSegments(slugs).join('/')}`;
}

export function socialMetadata({ title, description, path, imagePath }: {
  title: string;
  description: string;
  path: string;
  imagePath: string;
}): Pick<Metadata, 'openGraph' | 'twitter' | 'alternates'> {
  const absolute = (pathname: string) => new URL(`${basePath}${pathname}`, siteUrl).href;
  const isHome = title === siteName;
  const socialTitle = isHome ? homeTitle : `${title} · ${siteName}`;
  const image = { url: absolute(imagePath), ...socialImageSize, alt: isHome ? homeTitle : `${siteName} — ${title}` };
  return {
    alternates: { canonical: absolute(path) },
    openGraph: {
      type: 'website', locale: 'en_US', siteName,
      title: socialTitle, description, url: absolute(path),
      images: [{ ...image, type: 'image/png' }],
    },
    twitter: { card: 'summary_large_image', site: '@bloxwap', title: socialTitle, description, images: [image] },
  };
}
