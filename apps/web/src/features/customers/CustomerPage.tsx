import { useParams } from 'react-router';
import { ButtonLink, ErrorState, Loading, PageHeader } from '../../components';
import { mayOpen } from '../../session/RequireRole';
import { useCurrentUser } from '../../session/session';
import { CustomerDetails } from './CustomerDetails';
import { CustomerStatusBadge } from './CustomerStatusBadge';
import { SavedAddresses } from './SavedAddresses';
import { useCustomer } from './use-customer';

const back = { to: '/customers', label: 'Customers' };

/** An account, as our staff see it. */
export function CustomerPage() {
  const id = useParams().id!;
  const { role } = useCurrentUser();
  const { data: customer, isPending, error, refetch } = useCustomer(id);

  if (!customer) {
    return (
      <>
        <PageHeader title="Customer" back={back} />
        {isPending ? <Loading /> : <ErrorState error={error} onRetry={() => refetch()} />}
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={customer.name}
        back={back}
        actions={<ButtonLink to={`/shipments?customer=${id}`}>Show shipments</ButtonLink>}
      >
        <CustomerStatusBadge status={customer.status} />
      </PageHeader>
      <CustomerDetails customer={customer} />
      {mayOpen(role, { roles: ['dispatcher'] }) && (
        <SavedAddresses customerId={id} canEdit={role === 'admin'} />
      )}
    </>
  );
}
