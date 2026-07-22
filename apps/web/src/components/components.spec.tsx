import { SHIPMENT_STATUSES, type Page } from '@haulboard/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type FormEvent } from 'react';
import { failure, fakeApi } from '../../test/fake-api';
import { useCursorList } from '../api/cursor-list';
import {
  Button,
  Dialog,
  EmptyState,
  LoadMore,
  SelectField,
  StatusBadge,
  Table,
  TextField,
  ToastProvider,
  useToast,
} from '.';

describe('Button', () => {
  it('ignores clicks while it is busy, but keeps the focus', async () => {
    const onClick = jest.fn();
    const onSubmit = jest.fn((event: FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" busy onClick={onClick}>
          Save
        </Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    await userEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });
});

describe('fields', () => {
  it('connect the label, the hint and the error to the control', () => {
    render(
      <>
        <TextField label="Weight" hint="In kilograms" error="Enter a number" />
        <SelectField label="Carrier" placeholder="Choose a carrier" options={[]} />
      </>,
    );
    const weight = screen.getByLabelText('Weight');
    expect(weight).toHaveAccessibleDescription('In kilograms Enter a number');
    expect(weight).toBeInvalid();
    expect(screen.getByLabelText('Carrier')).toBeValid();
  });
});

describe('StatusBadge', () => {
  it('has words for every shipment status', () => {
    render(SHIPMENT_STATUSES.map((status) => <StatusBadge key={status} status={status} />));
    expect(document.body).toHaveTextContent(/Out for delivery/);
    expect(document.body).not.toHaveTextContent(/_/);
  });
});

describe('Dialog', () => {
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Cancel shipment</Button>
        {open && (
          <Dialog
            title="Cancel this shipment?"
            description="The carrier will be told."
            closeLabel="Keep it"
            onClose={() => setOpen(false)}
          />
        )}
      </>
    );
  }

  it('is named by its title, reads its description out and closes', async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel shipment' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel this shipment?' });
    expect(dialog).toHaveAccessibleDescription('The carrier will be told.');

    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays while it is busy', async () => {
    const onClose = jest.fn();
    render(
      <Dialog title="Cancel this shipment?" closeLabel="Keep it" busy onClose={onClose}>
        The carrier will be told.
      </Dialog>,
    );
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    const escapeKey = new Event('cancel', { cancelable: true });
    fireEvent(dialog, escapeKey);
    expect(escapeKey.defaultPrevented).toBe(true);

    dialog.close();
    fireEvent(dialog, new Event('close'));
    expect(dialog).toHaveAttribute('open');

    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Toast', () => {
  afterEach(() => jest.useRealTimers());

  function Example() {
    const toast = useToast();
    return (
      <>
        <Button onClick={() => toast('Saved')}>Save</Button>
        <Button onClick={() => toast('Not saved', 'error')}>Fail</Button>
      </>
    );
  }

  it('goes away by itself, except for errors', async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: (ms) => jest.advanceTimersByTime(ms) });
    render(<Example />, { wrapper: ToastProvider });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Fail' }));
    expect(screen.getByText('Saved')).toBeInTheDocument();

    act(() => jest.advanceTimersByTime(10_000));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByText('Not saved')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Not saved')).not.toBeInTheDocument();
  });
});

describe('a table with pages', () => {
  function Bins({ zone }: { zone?: string }) {
    const list = useCursorList<{ code: string }>('/api/bins', { zone });
    if (list.isPending) return null;
    return (
      <>
        <Table
          caption="Bins"
          rows={list.items}
          rowKey={(bin) => bin.code}
          columns={[{ header: 'Bin', cell: (bin) => bin.code }]}
          empty={<EmptyState title="No bins" />}
        />
        <LoadMore {...list} />
      </>
    );
  }
  const show = (zone?: string) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Bins zone={zone} />
      </QueryClientProvider>,
    );
  };
  const rows = () => screen.getAllByRole('rowheader').map(({ textContent }) => textContent);

  it('loads the next page below the first, and can try again', async () => {
    let failures = 1;
    fakeApi({
      'GET /api/bins': ({ query }) => {
        const page = (codes: string[], nextCursor: string | null): Page<{ code: string }> => ({
          items: codes.map((code) => ({ code })),
          nextCursor,
        });
        if (query.get('cursor') !== 'next') return { body: page(['A-01', 'A-02'], 'next') };
        if (failures-- > 0) return failure(409, 'conflict', 'Not now');
        return { body: page(['A-03'], null) };
      },
    });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
    expect(rows()).toEqual(['A-01', 'A-02']);

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('All 3 shown')).toBeInTheDocument();
    expect(rows()).toEqual(['A-01', 'A-02', 'A-03']);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('shows the empty state instead of a table without rows', async () => {
    fakeApi({ 'GET /api/bins': () => ({ body: { items: [], nextCursor: null } }) });
    show('cold');
    expect(await screen.findByText('No bins')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
