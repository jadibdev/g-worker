import { describe, expect, it } from 'vitest';
import { emailsLeftOf, trialLimitReached } from '../src/lib/allowance';

describe('emailsLeftOf', () => {
  it('is the allowance minus what is used, never below zero', () => {
    expect(emailsLeftOf({ allowanceEnforced: true, emailAllowance: 15, emailsUsed: 4 })).toBe(11);
    expect(emailsLeftOf({ allowanceEnforced: true, emailAllowance: 15 })).toBe(15);
    expect(emailsLeftOf({ allowanceEnforced: true, emailAllowance: 15, emailsUsed: 20 })).toBe(0);
  });

  it('shows nothing where the limit is not enforced or the numbers are missing', () => {
    expect(emailsLeftOf({ emailAllowance: 15, emailsUsed: 4 })).toBeNull();
    expect(emailsLeftOf({ allowanceEnforced: false, emailAllowance: 15 })).toBeNull();
    expect(emailsLeftOf({ allowanceEnforced: true })).toBeNull();
    expect(emailsLeftOf(null)).toBeNull();
  });
});

describe('trialLimitReached', () => {
  const client = { allowanceEnforced: true, emailAllowance: 15, emailsUsed: 0, triageLimit: 200, emailsTriaged: 41 };
  it('names the limit that stops the account, and none on a self-hosted instance', () => {
    expect(trialLimitReached(client)).toBeNull();
    expect(trialLimitReached({ ...client, emailsTriaged: 200 })).toBe('checked');
    expect(trialLimitReached({ ...client, emailsTriaged: 200, emailsUsed: 15 })).toBe('allowance');
    expect(trialLimitReached({ ...client, emailsTriaged: 200, allowanceEnforced: false })).toBeNull();
  });
});
