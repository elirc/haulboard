import { ErrorState, Loading, PageHeader } from '../../components';
import { useCurrentUser } from '../../session/session';
import { CustomerDetails } from './CustomerDetails';
import { SavedAddresses } from './SavedAddresses';
import { useCustomer } from './use-customer';

/** The customer's own account. */
export function AccountPage() {
  const id = useCurrentUser().customerId!;
  const { data: customer, isPending, error, refetch } = useCustomer(id);

  return (
    <>
      <PageHeader title="Account">{customer?.name}</PageHeader>
      {isPending && <Loading />}
      {error && !customer && <ErrorState error={error} onRetry={() => refetch()} />}
      {customer && <CustomerDetails customer={customer} />}
      <SavedAddresses customerId={id} canEdit />
    </>
  );
}
