import { canTransition, isFinalStatus, nextStatuses, SHIPMENT_STATUSES } from './shipment-status';

describe('shipment status transitions', () => {
  it('follows the normal path one step at a time', () => {
    expect(canTransition('created', 'booked')).toBe(true);
    expect(canTransition('booked', 'picked_up')).toBe(true);
    expect(canTransition('picked_up', 'in_transit')).toBe(true);
    expect(canTransition('in_transit', 'out_for_delivery')).toBe(true);
    expect(canTransition('out_for_delivery', 'delivered')).toBe(true);
  });

  it('never leaves a final status', () => {
    for (const to of SHIPMENT_STATUSES) {
      expect(canTransition('delivered', to, { allowSkips: true })).toBe(false);
      expect(canTransition('cancelled', to, { allowSkips: true })).toBe(false);
    }
    expect(isFinalStatus('delivered')).toBe(true);
    expect(isFinalStatus('exception')).toBe(false);
  });

  it('lets carrier events skip forward, but not people', () => {
    expect(canTransition('booked', 'out_for_delivery')).toBe(false);
    expect(canTransition('booked', 'out_for_delivery', { allowSkips: true })).toBe(true);
  });

  it('does not skip backwards or out of "created"', () => {
    expect(canTransition('in_transit', 'picked_up', { allowSkips: true })).toBe(false);
    expect(canTransition('created', 'delivered', { allowSkips: true })).toBe(false);
  });

  it('reopens a delivered shipment only when asked to', () => {
    expect(canTransition('delivered', 'exception')).toBe(false);
    expect(canTransition('delivered', 'exception', { allowReopen: true })).toBe(true);
    expect(canTransition('cancelled', 'exception', { allowReopen: true })).toBe(false);
  });

  it('lets a pickup clear an exception, such as a failed label or a missed pickup', () => {
    expect(canTransition('exception', 'picked_up')).toBe(true);
    expect(canTransition('exception', 'booked', { allowSkips: true })).toBe(false);
  });

  it('can cancel until the goods are picked up', () => {
    expect(nextStatuses('booked')).toContain('cancelled');
    expect(nextStatuses('picked_up')).not.toContain('cancelled');
  });
});
