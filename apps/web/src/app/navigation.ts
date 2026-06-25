import type { Role } from '@haulboard/contracts';
import { hasRole } from '../session/RequireRole';
import { NAV_GROUPS, type Section } from './section';

/** The sections a role may open, by group. Groups without any are left out. */
export function navigationFor(role: Role, sections: readonly Section[]) {
  const visible = sections.filter(({ roles }) => hasRole(role, roles));
  return NAV_GROUPS.map((group) => ({
    group,
    sections: visible.filter((section) => section.group === group),
  })).filter((entry) => entry.sections.length > 0);
}
