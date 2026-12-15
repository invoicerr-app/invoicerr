import { connect } from '@nats-io/transport-node';
import { type Mock, vi } from 'vitest';

import { NatsJobBroker } from '../nats/nats-broker';
import { readNatsSettings } from '../queue-backend';

vi.mock('@nats-io/transport-node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nats-io/transport-node')>()),
  connect: vi.fn(),
}));

describe('NatsJobBroker.connect', () => {
  beforeEach(() => {
    (connect as Mock).mockReset().mockRejectedValue(new Error('no server in this test'));
  });

  it('hands the URL credentials to the client, not inside the server list', async () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://fake-user:fake-pass@nats:4222' });
    await expect(NatsJobBroker.connect(settings)).rejects.toThrow('no server in this test');
    const options = (connect as Mock).mock.calls[0][0];
    expect(options).toMatchObject({ servers: ['nats://nats:4222'], user: 'fake-user', pass: 'fake-pass' });
  });

  it('hands a token to the client', async () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://nats:4222', NATS_TOKEN: 'fake-token' });
    await expect(NatsJobBroker.connect(settings)).rejects.toThrow('no server in this test');
    const options = (connect as Mock).mock.calls[0][0];
    expect(options).toMatchObject({ servers: ['nats://nats:4222'], token: 'fake-token' });
  });

  it('sends no credential when none is configured', async () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://nats:4222' });
    await expect(NatsJobBroker.connect(settings)).rejects.toThrow('no server in this test');
    const options = (connect as Mock).mock.calls[0][0];
    expect(options).not.toHaveProperty('user');
    expect(options).not.toHaveProperty('pass');
    expect(options).not.toHaveProperty('token');
  });
});
