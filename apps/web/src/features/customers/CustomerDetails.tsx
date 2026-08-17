import type { BillingCycle, CustomerView } from '@haulboard/contracts';
import { Card, DateTime, Facts } from '../../components';

const CYCLES: Record<BillingCycle, string> = {
  monthly: 'Once a month',
  per_delivery: 'After each delivery',
};

export function CustomerDetails({ customer }: { customer: CustomerView }) {
  return (
    <Card title="Details">
      <Facts
        items={{
          Code: customer.code,
          'Billing email': customer.billingEmail,
          'Payment terms': `${customer.paymentTermsDays} days`,
          Invoices: CYCLES[customer.billingCycle],
          Currency: customer.currency,
          'Customer since': <DateTime value={customer.createdAt} dateOnly />,
        }}
      />
    </Card>
  );
}
