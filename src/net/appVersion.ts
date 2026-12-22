// Has the site been updated since this page loaded? Every build's main script
// has a name of its own, so the page as it's served now says which is current.

const MAIN = /\/assets\/index-[\w-]+\.js/;

/** Null: couldn't tell (offline, most likely). */
export async function onLatestBuild(): Promise<boolean | null> {
  if (import.meta.env.DEV) return true;
  const mine = [...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((s) => MAIN.exec(s.src)?.[0]).find(Boolean);
  if (!mine) return null;
  try {
    const page = await fetch('/', { cache: 'no-store' });
    if (!page.ok) return null;
    const live = MAIN.exec(await page.text())?.[0];
    return live ? live === mine : null;
  } catch {
    return null;
  }
}
