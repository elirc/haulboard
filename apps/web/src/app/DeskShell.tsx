import { useState } from 'react';
import { Link, NavLink } from 'react-router';
import { Button } from '../components';
import { useCurrentUser } from '../session/session';
import { Main, SkipLink } from './Main';
import { navigationFor } from './navigation';
import type { Section } from './section';
import { SignOutButton } from './SignOutButton';
import styles from './DeskShell.module.css';

/** Navigation at the side, or behind a menu button when the window is narrow. */
export function DeskShell({ sections }: { sections: readonly Section[] }) {
  const user = useCurrentUser();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className={styles.layout}>
      <SkipLink />
      <header className={styles.side}>
        <div className={styles.bar}>
          <Link className={styles.brand} to="/">
            Haulboard
          </Link>
          <span className={styles.menuButton}>
            <Button
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              Menu
            </Button>
          </span>
        </div>
        <div id="site-menu" className={`${styles.menu} ${menuOpen ? styles.open : ''}`}>
          <nav
            className={styles.nav}
            aria-label="Main"
            // Clicks on the links end up here. The menu has done its work then.
            onClick={() => setMenuOpen(false)}
          >
            <NavLink className={styles.link} to="/" end>
              Home
            </NavLink>
            {navigationFor(user.role, sections).map(({ group, sections: links }) => (
              <div key={group}>
                <h2 className={styles.group} id={`nav-${group}`}>
                  {group}
                </h2>
                <ul aria-labelledby={`nav-${group}`}>
                  {links.map(({ path, label }) => (
                    <li key={path}>
                      <NavLink className={styles.link} to={`/${path}`}>
                        {label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className={styles.account}>
            <p className={styles.name}>{user.name}</p>
            <p className={styles.role}>{user.role}</p>
            <SignOutButton />
          </div>
        </div>
      </header>
      <Main className={styles.main} />
    </div>
  );
}
