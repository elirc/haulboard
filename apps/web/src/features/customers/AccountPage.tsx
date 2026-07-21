import { ErrorState, Loading, PageHeader } from '../../components';
import { useCurrentUser } from '../../session/session';
import { CustomerDetails } from './CustomerDetails';
import { CustomerStatusBadge } from './CustomerStatusBadge';
import { SavedAddresses } from './SavedAddresses';
import { useCustomer } from './use-customer';

/** The customer's own account. */
export function AccountPage() {
  const id = useCurrentUser().customerId!;
  const { data: customer, isPending, error, refetch } = useCustomer(id);

  const isBlocked = customer !== undefined && customer.status !== 'active';

  return (
    <>
      <PageHeader title="Account">
        {customer && (
          <>
            {customer.name} {isBlocked && <CustomerStatusBadge status={customer.status} />}
          </>
        )}
      </PageHeader>
      {isBlocked && (
        <p>You cannot book new shipments at the moment. What is on its way continues.</p>
      )}
      {isPending && <Loading />}
      {error && !customer && <ErrorState error={error} onRetry={() => refetch()} />}
      {customer && <CustomerDetails customer={customer} />}
      <SavedAddresses customerId={id} canEdit />
    </>
  );
}
