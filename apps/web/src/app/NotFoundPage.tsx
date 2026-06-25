import { ButtonLink, EmptyState, PageHeader } from '../components';

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        title="There is nothing at this address"
        action={<ButtonLink to="/">Go to Home</ButtonLink>}
      >
        The link may be old, or part of it may be missing.
      </EmptyState>
    </>
  );
}
