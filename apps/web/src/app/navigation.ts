import type { Role } from '@haulboard/contracts';
import { mayOpen } from '../session/RequireRole';
import { NAV_GROUPS, type Section } from './section';

/** The sections a role may open, by group. Groups without any are left out. */
export function navigationFor(role: Role, sections: readonly Section[]) {
  const visible = sections.filter((section) => mayOpen(role, section));
  return NAV_GROUPS.map((group) => ({
    group,
    sections: visible.filter((section) => section.group === group),
  })).filter((entry) => entry.sections.length > 0);
}
