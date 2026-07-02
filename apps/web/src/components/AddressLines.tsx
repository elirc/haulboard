import type { Address } from '@haulboard/contracts';
import styles from './AddressLines.module.css';

/** A whole address, one line for each part. */
export function AddressLines({ address }: { address: Address }) {
  const { name, line1, line2, city, region, postalCode, country, phone } = address;
  return (
    <address className={styles.address}>
      <strong>{name}</strong>
      <span>{line1}</span>
      {line2 && <span>{line2}</span>}
      <span>
        {city}, {region} {postalCode}
        {country !== 'US' && `, ${country}`}
      </span>
      {phone && <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>}
    </address>
  );
}
