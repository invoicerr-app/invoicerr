import { FetchKsefHttpClient } from './fetch-http-client';

vi.mock('@/lib/sleep', () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('FetchKsefHttpClient', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a JSON body with its content type on a POST and returns the parsed response', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = new FetchKsefHttpClient();

    const res = await client.request({
      method: 'POST',
      path: 'https://ksef.example/api',
      body: { a: 1 },
      headers: { Authorization: 'Bearer t' },
    });

    expect(res).toEqual({ status: 200, body: { ok: true } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://ksef.example/api');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer t' });
  });

  it('sends no body and no content type on a GET', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));
    const client = new FetchKsefHttpClient();

    await client.request({ method: 'GET', path: 'https://ksef.example/api', body: { ignored: true } });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({});
  });

  it('retries a 5xx and returns the first non-5xx response', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(201, { id: 1 }));
    const client = new FetchKsefHttpClient({ maxRetries: 2 });

    const res = await client.request({ method: 'GET', path: 'https://ksef.example/api' });

    expect(res).toEqual({ status: 201, body: { id: 1 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never retries a 4xx', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: 'bad' }));
    const client = new FetchKsefHttpClient({ maxRetries: 3 });

    const res = await client.request({ method: 'GET', path: 'https://ksef.example/api' });

    expect(res).toEqual({ status: 400, body: { error: 'bad' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns the last 5xx once the retries are used up', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(502, { error: 'gateway' }));
    const client = new FetchKsefHttpClient({ maxRetries: 2 });

    const res = await client.request({ method: 'GET', path: 'https://ksef.example/api' });

    expect(res).toEqual({ status: 502, body: { error: 'gateway' } });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries a network error and rethrows it once the retries are used up', async () => {
    const failure = new Error('socket hang up');
    fetchMock.mockRejectedValue(failure);
    const client = new FetchKsefHttpClient({ maxRetries: 1 });

    await expect(client.request({ method: 'GET', path: 'https://ksef.example/api' })).rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a 5xx', () => Promise.resolve(jsonResponse(502, {}))],
    ['a network error', () => Promise.reject(new Error('socket hang up'))],
  ])('makes a single attempt on %s when the request says so', async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    const client = new FetchKsefHttpClient({ maxRetries: 3 });

    await client
      .request({ method: 'POST', path: 'https://ksef.example/api', retry: false })
      .catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
