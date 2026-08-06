import { OWN_FLEET, type ProofOfDeliveryView, type ShipmentDetail } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Card, DateTime, ErrorState } from '../../components';
import styles from './ProofsOfDelivery.module.css';

/** Who took the goods from our own drivers. Other carriers do not send us a proof. */
export function ProofsOfDelivery({ shipment }: { shipment: ShipmentDetail }) {
  const path = `/api/shipments/${shipment.id}/proofs`;
  const { data, error, refetch } = useQuery({
    // The time is part of the key, so a delivery that just came in fetches its proof.
    queryKey: ['/api/shipments', shipment.id, 'proofs', shipment.statusOccurredAt],
    queryFn: ({ signal }) => api.get<ProofOfDeliveryView[]>(path, { signal }),
    enabled: shipment.legs.some(({ carrier }) => carrier.id === OWN_FLEET),
  });
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  return data?.map((proof) => (
    <Card key={proof.id} title="Proof of delivery">
      <p>
        Taken by {proof.recipientName}, <DateTime value={proof.deliveredAt} />
      </p>
      <div className={styles.pictures}>
        {proof.photoUrl && (
          <a href={proof.photoUrl} target="_blank" rel="noreferrer">
            <img src={proof.photoUrl} alt="The delivered goods" />
          </a>
        )}
        {proof.signatureUrl && (
          <img src={proof.signatureUrl} alt={`Signature of ${proof.recipientName}`} />
        )}
      </div>
    </Card>
  ));
}
