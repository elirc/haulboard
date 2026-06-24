import type { CarrierAnswer } from './http';

/** Thrown by the control API when a request cannot be carried out. */
export class ControlError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ControlError';
  }
}

/** Thrown while a carrier handles a call, to stop and send this answer. */
export class Refusal extends Error {
  constructor(readonly answer: CarrierAnswer) {
    super(`Refused with status ${answer.status}`);
    this.name = 'Refusal';
  }
}
