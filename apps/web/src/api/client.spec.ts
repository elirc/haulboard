import { failure, fakeApi } from '../../test/fake-api';
import { api, RequestError } from './client';
import { fieldErrors } from './errors';

const failed = async (call: Promise<unknown>): Promise<RequestError> => {
  const error: unknown = await call.catch((reason: unknown) => reason);
  if (error instanceof RequestError) return error;
  throw new Error(`Expected a RequestError, got ${String(error)}`);
};

describe('api', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sends filters and leaves out the empty ones', async () => {
    fakeApi({ 'GET /api/things': ({ query }) => ({ body: { query: query.toString() } }) });
    const query = { status: 'booked', search: '', cursor: null, limit: 25, late: false };
    expect(await api.get('/api/things', { query })).toEqual({
      query: 'status=booked&limit=25&late=false',
    });
  });

  it('sends JSON and accepts an empty answer', async () => {
    let seen: unknown;
    fakeApi({
      'POST /api/things': ({ body, headers }) => {
        seen = [body, headers.get('Content-Type')];
        return { status: 204 };
      },
    });
    expect(await api.post('/api/things', { name: 'Pallet' })).toBeUndefined();
    expect(seen).toEqual([{ name: 'Pallet' }, 'application/json']);
  });

  it('turns an ApiError into a typed error with the request id', async () => {
    const details = [{ path: 'email', message: 'Invalid email address' }];
    fakeApi({
      'POST /api/things': () => failure(422, 'invalid_input', 'Some fields are not valid', details),
    });
    const error = await failed(api.post('/api/things', {}));
    expect(error).toMatchObject({
      status: 422,
      code: 'invalid_input',
      message: 'Some fields are not valid',
      requestId: 'req_test',
    });
    expect(fieldErrors(error)).toEqual({ email: 'Invalid email address' });
  });

  it('copes with an answer that does not come from the API', async () => {
    fakeApi({
      'GET /api/things': () => ({
        status: 502,
        body: '<html>Bad Gateway</html>',
        headers: { 'X-Request-Id': 'req_proxy' },
      }),
    });
    const error = await failed(api.get('/api/things'));
    expect(error).toMatchObject({ status: 502, code: 'bad_answer', requestId: 'req_proxy' });
    expect(error.message).not.toContain('<html>');
  });

  it('does not promise that a refusal by the proxy will pass', async () => {
    fakeApi({ 'POST /api/photos': () => ({ status: 413, body: '<html>Too Large</html>' }) });
    const error = await failed(api.post('/api/photos', {}));
    expect(error.message).toBe('The server refused this request (413)');
  });

  it('says so when a good answer is not JSON', async () => {
    fakeApi({ 'GET /api/things': () => ({ body: '<!doctype html>' }) });
    expect(await failed(api.get('/api/things'))).toMatchObject({ code: 'bad_answer' });
  });

  it('reports a lost connection without a status', async () => {
    globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await failed(api.get('/api/things'))).toMatchObject({ status: null, code: 'network' });
  });

  it('warns that a write may have been saved when the answer takes too long', async () => {
    fakeApi({});
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    const error = await failed(api.post('/api/things', {}));
    expect(error.code).toBe('timeout');
    expect(error.message).toContain('Check whether your change was saved');
  });

  it('does not call it a failure when the caller gave up', async () => {
    fakeApi({});
    const reason = new Error('left the page');
    await expect(api.get('/api/things', { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );
  });
});
