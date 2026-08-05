import { Link, Navigate } from 'react-router';
import { navigationFor } from '../../app/navigation';
import type { Section } from '../../app/section';
import { Card, EmptyState, PageHeader } from '../../components';
import { useCurrentUser } from '../../session/session';
import styles from './HomePage.module.css';

/**
 * Where everybody lands. Drivers have no side navigation, so this is also their menu once
 * they have more than one page.
 */
export function HomePage({ sections }: { sections: readonly Section[] }) {
  const user = useCurrentUser();
  const groups = navigationFor(user.role, sections);

  // With one page to go to, a driver should not need a tap to get there.
  const [only, ...others] = groups.flatMap((group) => group.sections);
  if (user.role === 'driver' && only && others.length === 0) {
    return <Navigate to={`/${only.path}`} replace />;
  }

  return (
    <>
      <PageHeader title="Home">Signed in as {user.name}</PageHeader>
      {groups.length === 0 ? (
        <EmptyState title="Nothing here for you yet">
          Pages show up here as soon as they are ready for your role.
        </EmptyState>
      ) : (
        <div className={styles.groups}>
          {groups.map(({ group, sections: links }) => (
            <Card key={group} title={group}>
              <ul className={styles.links}>
                {links.map(({ path, label }) => (
                  <li key={path}>
                    <Link className={styles.link} to={`/${path}`}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
