import { describe, expect, it } from 'vitest';
import { emailsLeftOf } from '../src/lib/allowance';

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
