import type { BinRef } from '@haulboard/contracts';
import styles from './BinCode.module.css';

/** Always in one piece, because people compare it with the label on the shelf. */
export function BinCode({ bin }: { bin: BinRef }) {
  return <span className={styles.code}>{bin.code}</span>;
}
