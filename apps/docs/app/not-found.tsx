import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { HomeLayout } from '@/components/home-layout';
import { SiteFooter } from '@/components/site-footer';
import { assetUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Page not found',
  description: 'The requested documentation page does not exist. Open the documentation or use one of the site indexes.',
  robots: { index: false },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};

export default function NotFound() {
  return <HomeLayout>
    <main id="main-content" className="not-found" tabIndex={-1}>
      <p className="eyebrow">404 / SILENCE</p>
      <h1>That page is missing.</h1>
      <p>The page you requested does not exist on this site. It may have moved, or the URL may be wrong. Head back to the documentation, or open the sound board on the home page.</p>
      <Link href="/docs/" className="hig-button" data-intent="primary">Open documentation <ArrowRight aria-hidden="true" /></Link>
      <nav className="not-found-links" aria-label="Site indexes">
        <Link href="/">Home</Link>
        <Link href="/docs/">Documentation</Link>
        <a href={assetUrl('/llms.txt')}>llms.txt</a>
        <a href={assetUrl('/sitemap.xml')}>Sitemap</a>
      </nav>
    </main>
    <SiteFooter />
  </HomeLayout>;
}
