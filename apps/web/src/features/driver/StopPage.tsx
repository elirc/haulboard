import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  AddressLines,
  Badge,
  Button,
  ButtonLink,
  Card,
  DateTime,
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  useToast,
} from '../../components';
import { CompleteForm } from './CompleteForm';
import { useDriverDay, useStep, type Route, type Step, type Stop } from './driver-day';
import { FailDialog } from './FailDialog';
import { StepNote, WaitingNote } from './StepNote';
import { badgeOf, isDone, parcelsOf, whyWait } from './stop-words';
import styles from './StopPage.module.css';

const TODAY = { to: '/route', label: 'Today' };

interface StopProps {
  route: Route;
  stop: Stop;
}

export function StopPage() {
  const { id } = useParams();
  const { routes, isPending, error, refetch } = useDriverDay();
  const route = routes?.find(({ stops }) => stops.some((stop) => stop.id === id));
  const stop = route?.stops.find((one) => one.id === id);
  // The key gives every stop a page of its own, with nothing left from the one before.
  if (route && stop) return <StopView key={stop.id} route={route} stop={stop} />;
  return (
    <>
      <PageHeader title="Stop" back={TODAY} />
      {routes ? (
        <EmptyState
          title="This stop is not on your route"
          action={<ButtonLink to="/route">Go to Today</ButtonLink>}
        />
      ) : isPending ? (
        <Loading />
      ) : (
        <ErrorState error={error} onRetry={() => refetch()} />
      )}
    </>
  );
}

function StopView({ route, stop }: StopProps) {
  const isPickup = stop.kind === 'pickup';
  const { text, tone } = badgeOf(stop);
  // Here and not in Work, which goes away as soon as the stop is done.
  const steps = {
    arrive: useStep(stop, 'arrive'),
    complete: useStep(stop, 'complete'),
    fail: useStep(stop, 'fail'),
  };
  // Keep the form until we know how it went, so that nothing is lost after an error.
  const isBusyHere = steps.complete.isPending || steps.fail.isPending;
  const navigate = useNavigate();
  const toast = useToast();
  function leave(message: string) {
    toast(message);
    void navigate(TODAY.to);
  }

  return (
    <>
      <PageHeader title={stop.address.name} back={TODAY}>
        <Badge tone={tone}>{text}</Badge> Stop {stop.position} of {route.stops.length}
      </PageHeader>
      <Card title={isPickup ? 'Pick up here' : 'Deliver here'}>
        <div className={styles.place}>
          <AddressLines address={stop.address} />
          <p>
            {parcelsOf(stop)}, shipment {stop.shipment.reference}
          </p>
        </div>
      </Card>
      {isDone(stop) && !isBusyHere ? (
        <Result stop={stop} />
      ) : (
        <Work route={route} stop={stop} steps={steps} leave={leave} />
      )}
    </>
  );
}

function Result({ stop }: { stop: Stop }) {
  return (
    <Card title={stop.status === 'failed' ? 'Not done' : 'Done'}>
      {stop.failureReason && <p>{stop.failureReason}</p>}
      {stop.recipientName && <p>Taken by {stop.recipientName}</p>}
      <p>
        <DateTime value={stop.finishedAt} />
      </p>
      {stop.isWaiting && <WaitingNote />}
    </Card>
  );
}

interface WorkProps extends StopProps {
  steps: Record<'arrive' | 'complete' | 'fail', Step>;
  /** Back to the list, with a word about what was done. */
  leave: (message: string) => void;
}

function Work({ route, stop, steps: { arrive, complete, fail }, leave }: WorkProps) {
  const [failing, setFailing] = useState(false);
  const isPickup = stop.kind === 'pickup';
  const wait = whyWait(route, stop);
  if (wait) return <p>{wait}</p>;
  if (stop.cancelled && isPickup) {
    return (
      <div className={styles.form}>
        <p>This shipment was cancelled. Leave the goods where they are.</p>
        <StepNote step={fail} />
        <Button
          variant="primary"
          busy={fail.isPending}
          onClick={() =>
            fail.start({ reason: 'The shipment was cancelled' }, () =>
              leave(`Stop ${stop.position} is skipped`),
            )
          }
        >
          Skip this stop
        </Button>
      </div>
    );
  }

  // It waits, and the driver closed the dialog.
  if (fail.isPending && !failing) return <Result stop={stop} />;

  const done = () => leave(`Stop ${stop.position} is done`);
  return (
    <>
      {stop.cancelled && (
        <p>This shipment was cancelled. Ask your dispatcher what to do with the goods.</p>
      )}
      {/* One note is enough, and the later step has it. */}
      {!complete.isPending && !fail.isPending && <StepNote step={arrive} />}
      {stop.status === 'planned' ? (
        <Button variant="primary" onClick={() => arrive.start()}>
          I have arrived
        </Button>
      ) : isPickup ? (
        <div className={styles.form}>
          <StepNote step={complete} />
          <Button
            variant="primary"
            busy={complete.isPending}
            onClick={() => complete.start({}, done)}
          >
            I have the goods
          </Button>
        </div>
      ) : (
        <Card title="Proof of delivery">
          <CompleteForm stop={stop} step={complete} onDone={done} />
        </Card>
      )}
      {!failing && <StepNote step={fail} />}
      <Button onClick={() => setFailing(true)}>
        {isPickup ? 'I could not pick up' : 'I could not deliver'}
      </Button>
      {failing && (
        <FailDialog
          stop={stop}
          step={fail}
          onDone={() => leave(`Stop ${stop.position} is closed`)}
          onClose={() => setFailing(false)}
        />
      )}
    </>
  );
}
