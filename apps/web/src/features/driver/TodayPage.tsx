import { Link } from 'react-router';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
} from '../../components';
import { formatDay } from '../../format';
import { useCurrentUser } from '../../session/session';
import { useDriverDay, type Route } from './driver-day';
import { WaitingNote } from './StepNote';
import { badgeOf, isDone, parcelsOf } from './stop-words';
import styles from './TodayPage.module.css';

export function TodayPage() {
  const { name } = useCurrentUser();
  const { routes, isPending, isFetching, error, refetch } = useDriverDay();
  return (
    <>
      {/* Phones are shared, so show whose route this is. */}
      <PageHeader title="Today">{name}</PageHeader>
      {routes?.some(({ stops }) => stops.some(({ isWaiting }) => isWaiting)) && <WaitingNote />}
      {routes ? (
        routes.map((route) => <RouteCard key={route.id} route={route} />)
      ) : isPending ? (
        <Loading />
      ) : (
        <ErrorState error={error} onRetry={() => refetch()} />
      )}
      {routes?.length === 0 && (
        <EmptyState title="No route for you today">
          Your dispatcher plans the routes. Look again when yours is ready.
        </EmptyState>
      )}
      {routes?.every(({ status }) => status !== 'started') && (
        <Button busy={isFetching} onClick={() => void refetch()}>
          Look again
        </Button>
      )}
    </>
  );
}

const ROUTE_BADGES = {
  draft: <Badge>Not started yet</Badge>,
  started: <Badge tone="active">On the road</Badge>,
  finished: <Badge tone="good">Finished</Badge>,
};

function RouteCard({ route }: { route: Route }) {
  const { name, day, vehicle, warehouse, status, stops } = route;
  const next = status === 'started' ? stops.find((stop) => !isDone(stop)) : undefined;
  return (
    <Card title={name} actions={ROUTE_BADGES[status]}>
      <div className={styles.about}>
        <p>
          {formatDay(day)} · {vehicle.code} · from {warehouse.name}
        </p>
        <p>
          {stops.filter(isDone).length} of {stops.length} stops done
        </p>
        {next && (
          <ButtonLink variant="primary" to={`stops/${next.id}`}>
            Go to stop {next.position}
          </ButtonLink>
        )}
      </div>
      <ol className={styles.stops}>
        {stops.map((stop) => {
          const { text, tone } = badgeOf(stop);
          return (
            <li key={stop.id}>
              <Link
                className={`${styles.stop} ${stop === next ? styles.next : ''}`}
                to={`stops/${stop.id}`}
              >
                <span className={styles.position}>{stop.position}</span>
                <span className={styles.what}>
                  <strong>{stop.address.name}</strong>
                  <span>
                    {stop.address.line1}, {stop.address.city}
                  </span>
                  <span className={styles.soft}>
                    {stop.kind === 'pickup' ? 'Pick up' : 'Deliver'} {parcelsOf(stop)}
                  </span>
                </span>
                <Badge tone={tone}>{text}</Badge>
              </Link>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
