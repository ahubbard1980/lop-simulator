import versions from 'virtual:sound-versions';

/** Where to fetch a sound: its address with its own version on it, so browsers can keep it until it's replaced (vite.config.ts's soundVersions). */
export function versioned(src: string): string {
  const v = versions[src.replace(/^\/audio\//, '')];
  return v ? `${src}?v=${v}` : src;
}
