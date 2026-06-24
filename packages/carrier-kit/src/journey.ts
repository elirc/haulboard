import { ControlError } from './errors';

/** The statuses of one carrier, in its own words. */
export interface Journey {
  /** The normal way, from booking to delivery. A status may appear more than once. */
  steps: readonly string[];
  /** What can go wrong, and the step that comes before it. */
  problems: Readonly<Record<string, { after: string; final?: boolean }>>;
  /** The last visit to this step is the depot near the receiver, where a parcel goes after a problem. */
  depot: string;
}

export interface Position {
  /** Index in `steps` of the last normal step. */
  step: number;
  /** The current status. Differs from the step after a problem. */
  status: string;
}

export const depotStep = (journey: Journey): number => journey.steps.lastIndexOf(journey.depot);

/** Every position from here up to the next `to`, the last one included. */
export function walk(journey: Journey, from: Position, to: string): Position[] {
  const { steps, problems } = journey;
  const target = problems[to];
  if (!target && !steps.includes(to)) {
    const known = [...new Set([...steps, ...Object.keys(problems)])].join(', ');
    throw new ControlError(422, `Unknown status ${to}. Use one of ${known}`);
  }

  const problem = problems[from.status];
  const finished = problem?.final || from.step === steps.length - 1;
  // After a problem the parcel is scanned at the depot again.
  let step = problem ? depotStep(journey) - 1 : from.step;
  const goal = target ? steps.indexOf(target.after) : steps.indexOf(to, step + 1);
  if (finished || goal === -1) {
    throw new ControlError(409, `A parcel cannot go from ${from.status} to ${to}`);
  }

  const path: Position[] = [];
  while (step < goal) {
    step += 1;
    path.push({ step, status: steps[step] ?? to });
  }
  if (target) path.push({ step, status: to });
  return path;
}
