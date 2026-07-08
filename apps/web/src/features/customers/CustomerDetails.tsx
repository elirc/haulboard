import type { CustomerView } from '@haulboard/contracts';
import { Card, DateTime, Facts } from '../../components';

export function CustomerDetails({ customer }: { customer: CustomerView }) {
  return (
    <Card title="Details">
      <Facts
        items={{
          Code: customer.code,
          'Billing email': customer.billingEmail,
          'Payment terms': `${customer.paymentTermsDays} days`,
          Currency: customer.currency,
          'Customer since': <DateTime value={customer.createdAt} dateOnly />,
        }}
      />
    </Card>
  );
}
