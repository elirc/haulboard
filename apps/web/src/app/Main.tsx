import { useEffect, useRef } from 'react';
import { Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router';
import styles from './Main.module.css';

/** The area where pages appear. Its direct children are stacked with a gap between them. */
export function Main({ className }: { className: string | undefined }) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const shownPath = useRef(pathname);
  const isLoading = useNavigation().state === 'loading';

  // A new page starts at its beginning for the keyboard and for screen readers too,
  // unless it put the focus on a field of its own.
  useEffect(() => {
    if (pathname === shownPath.current) return;
    shownPath.current = pathname;
    const main = ref.current;
    if (!main?.contains(document.activeElement)) main?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <main
      ref={ref}
      id="main"
      className={`${styles.main} ${className}`}
      tabIndex={-1}
      aria-busy={isLoading || undefined}
    >
      {isLoading && <div className={styles.progress} />}
      <Outlet />
      <ScrollRestoration />
    </main>
  );
}

/** The first stop of the Tab key: past the navigation, straight to the page. */
export function SkipLink() {
  return (
    <a className={styles.skip} href="#main">
      Skip to content
    </a>
  );
}
