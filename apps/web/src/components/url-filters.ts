import { useState } from 'react';
import { useSearchParams } from 'react-router';

export interface UrlFilters<K extends string> {
  /** What the list shows now. Every filter that is not set is an empty string. */
  applied: Record<K, string>;
  /** What the fields show. It becomes `applied` with `apply()`. */
  draft: Record<K, string>;
  setDraft: (changes: Partial<Record<K, string>>) => void;
  /** Applies the draft, with these changes on top. */
  apply: (changes?: Partial<Record<K, string>>) => void;
  clear: () => void;
  /** True while at least one filter narrows the list. */
  isActive: boolean;
}

/**
 * Filters of a list, kept in the address. A link to the page keeps them, and so does
 * coming back from a detail page.
 *
 *     const filters = useUrlFilters(['q', 'status']);
 *     const list = useCursorList<Thing>('/api/things', filters.applied);
 */
export function useUrlFilters<K extends string>(names: readonly K[]): UrlFilters<K> {
  const [params, setParams] = useSearchParams();
  const read = () =>
    Object.fromEntries(names.map((name) => [name, params.get(name) ?? ''])) as Record<K, string>;
  const [draft, setDraft] = useState(read);

  // The address also changes from outside, through a link or the back button.
  const address = params.toString();
  const [seenAddress, setSeenAddress] = useState(address);
  if (address !== seenAddress) {
    setSeenAddress(address);
    setDraft(read());
  }

  const show = (values: Partial<Record<K, string>>) => {
    const next = new URLSearchParams();
    for (const name of names) {
      const value = values[name]?.trim();
      if (value) next.set(name, value);
    }
    // One entry in the history for the list, however often people change the filters.
    setParams(next, { replace: true, preventScrollReset: true });
  };

  return {
    applied: read(),
    draft,
    setDraft: (changes) => setDraft((current) => ({ ...current, ...changes })),
    apply: (changes) => show({ ...draft, ...changes }),
    clear: () => {
      // Also for text that was typed and never applied.
      setDraft(Object.fromEntries(names.map((name) => [name, ''])) as Record<K, string>);
      show({});
    },
    isActive: names.some((name) => params.has(name)),
  };
}
