import { useEffect } from 'react';

/**
 * Applies `data-theme="dark"|"light"` on <html> based on the OS preference.
 * In S1 the user has no manual override yet; Settings (S5) will introduce
 * a `System | Dark | Light` selector that takes precedence.
 */
export function useTheme(): void {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = (matches: boolean): void => {
      document.documentElement.dataset.theme = matches ? 'light' : 'dark';
    };
    apply(mq.matches);
    const handler = (e: MediaQueryListEvent): void => apply(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
}
