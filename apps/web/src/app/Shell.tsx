import { useCurrentUser } from '../session/session';
import { DeskShell } from './DeskShell';
import { DriverShell } from './DriverShell';
import type { Section } from './section';

/** The frame around every page. Drivers work on a phone, one hand free at best. */
export function Shell({ sections }: { sections: readonly Section[] }) {
  const { role } = useCurrentUser();
  return role === 'driver' ? <DriverShell /> : <DeskShell sections={sections} />;
}
