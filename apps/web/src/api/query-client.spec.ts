import { failure, fakeApi } from '../../test/fake-api';
import { api, RequestError } from './client';
import { createQueryClient } from './query-client';

describe('reads', () => {
  afterEach(() => jest.restoreAllMocks());

  const callsUntilGivingUp = async () => {
    const queryFn = jest.fn(() => api.get('/api/things'));
    const read = createQueryClient().fetchQuery({ queryKey: ['things'], queryFn, retryDelay: 0 });
    await expect(read).rejects.toBeInstanceOf(RequestError);
    return queryFn.mock.calls.length;
  };

  it('are tried again after a server fault', async () => {
    fakeApi({ 'GET /api/things': () => failure(503, 'unavailable', 'Not now') });
    expect(await callsUntilGivingUp()).toBe(3);
  });

  it('are tried again after a lost connection', async () => {
    globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await callsUntilGivingUp()).toBe(3);
  });

  it('are not repeated after a refusal', async () => {
    fakeApi({ 'GET /api/things': () => failure(403, 'forbidden', 'Not allowed') });
    expect(await callsUntilGivingUp()).toBe(1);
  });

  it('are not repeated after a timeout, which already took long enough', async () => {
    fakeApi({});
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    expect(await callsUntilGivingUp()).toBe(1);
  });
});
