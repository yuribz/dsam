import { describeError } from './errors';

describe('describeError', () => {
  it('reads the error message from a JSON Blob body', async () => {
    const err = { error: new Blob(['{"error":"bad"}'], { type: 'application/json' }) };

    expect(await describeError(err)).toBe('bad');
  });

  it('reads the error message from an object body', async () => {
    expect(await describeError({ error: { error: 'x' } })).toBe('x');
  });

  it('falls back to the message when a Blob body is not JSON', async () => {
    const err = { error: new Blob(['<html>oops</html>']), message: 'm' };

    expect(await describeError(err)).toBe('m');
  });

  it('uses the message when there is no body', async () => {
    expect(await describeError({ message: 'm' })).toBe('m');
  });

  it('says Unknown error when there is nothing to read', async () => {
    expect(await describeError(undefined)).toBe('Unknown error');
  });
});
