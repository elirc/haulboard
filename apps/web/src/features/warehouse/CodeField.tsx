import { useEffect, useRef, type ComponentProps, type SyntheticEvent } from 'react';
import { TextField } from '../../components';

const selectAll = (event: SyntheticEvent<HTMLInputElement>) => event.currentTarget.select();

/**
 * A code that people type or scan. A scanner types at the cursor, so what is in the field is
 * always selected: the next scan replaces it, also after a code that nothing has.
 */
export function CodeField({ error, ...field }: Omit<ComponentProps<typeof TextField>, 'ref'>) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!error) return;
    input.current?.focus();
    input.current?.select();
  }, [error]);

  return (
    <TextField
      {...field}
      ref={input}
      error={error}
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      onFocus={selectAll}
      onClick={selectAll}
    />
  );
}
