import { constantTimeEquals } from './constant-time-equals';

describe('constantTimeEquals', () => {
  it('accepts two equal strings', () => {
    expect(constantTimeEquals('s3cret-token', 's3cret-token')).toBe(true);
  });

  it('refuses two different strings of the same length', () => {
    expect(constantTimeEquals('s3cret-token', 's3cret-tokeN')).toBe(false);
  });

  it('refuses two strings of different lengths without throwing', () => {
    expect(() => constantTimeEquals('short', 'a-much-longer-secret')).not.toThrow();
    expect(constantTimeEquals('short', 'a-much-longer-secret')).toBe(false);
    expect(constantTimeEquals('s3cret-token', 's3cret-token-and-more')).toBe(false);
  });

  it('handles the empty string', () => {
    expect(constantTimeEquals('', '')).toBe(true);
    expect(constantTimeEquals('', 's3cret-token')).toBe(false);
    expect(constantTimeEquals('s3cret-token', '')).toBe(false);
  });
});
