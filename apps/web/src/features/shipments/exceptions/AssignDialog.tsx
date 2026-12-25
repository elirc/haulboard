import type { AssignExceptionInput, ExceptionDetail, PersonRef } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../../api/client';
import { fieldErrors } from '../../../api/errors';
import {
  Button,
  Dialog,
  ErrorState,
  FormError,
  Loading,
  SelectField,
  useToast,
} from '../../../components';
import { useExceptionChange } from './use-exception';

interface AssignDialogProps {
  exception: ExceptionDetail;
  onClose: () => void;
}

export function AssignDialog({ exception, onClose }: AssignDialogProps) {
  const { id, assignee } = exception;
  const formId = useId();
  const toast = useToast();
  const people = useQuery({
    queryKey: ['/api/exceptions', 'assignees'],
    queryFn: ({ signal }) => api.get<PersonRef[]>('/api/exceptions/assignees', { signal }),
  });
  const assign = useExceptionChange(
    id,
    (path, input: AssignExceptionInput) => api.put(`${path}/assignee`, input),
    ({ assignee: now }) => {
      toast(now ? `${now.name} has it now` : 'Nobody has it now');
      onClose();
    },
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = String(new FormData(event.currentTarget).get('assigneeId'));
    assign.mutate({ assigneeId: chosen || null, previousId: assignee?.id ?? null });
  }

  return (
    <Dialog
      title="Hand over"
      description={assignee ? `${assignee.name} has it now.` : 'Nobody has it yet.'}
      busy={assign.isPending}
      onClose={onClose}
      action={
        people.data && (
          <Button type="submit" form={formId} variant="primary" busy={assign.isPending}>
            Save
          </Button>
        )
      }
    >
      <FormError error={assign.error} />
      {people.isPending && <Loading />}
      {people.error && !people.data && (
        <ErrorState error={people.error} onRetry={() => people.refetch()} />
      )}
      {people.data && (
        <form id={formId} onSubmit={submit}>
          <SelectField
            label="Who takes care of it"
            name="assigneeId"
            placeholder="Nobody"
            options={people.data.map(({ id: value, name }) => ({ value, label: name }))}
            defaultValue={assignee?.id ?? ''}
            error={fieldErrors(assign.error).assigneeId}
          />
        </form>
      )}
    </Dialog>
  );
}
