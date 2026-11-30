import { describe, expect, it } from 'vitest';
import { ChannelNotConnectedError } from './authority-status-poller';

describe('ChannelNotConnectedError', () => {
  it('names the provider with the default "not connected" message', () => {
    const error = new ChannelNotConnectedError('pdp');

    expect(error.message).toBe(
      'The "pdp" channel is not connected (or its credentials are incomplete).',
    );
  });

  it('uses the caller detail instead of wrapping it in the default sentence', () => {
    const error = new ChannelNotConnectedError(
      'fr-pa',
      'No connected operator can declare e-reporting for this company.',
    );

    expect(error.message).toBe('No connected operator can declare e-reporting for this company.');
    expect(error.message).not.toMatch(/channel is not connected/);
  });
});
