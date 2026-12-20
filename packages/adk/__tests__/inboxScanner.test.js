import { describe, it, expect, vi } from 'vitest';
import { InboxScanner } from '../src/context/inboxScanner.js';

describe('InboxScanner - buildContactMap', () => {
  it('builds contact map and classifies relationships correctly', () => {
    // Instantiate with mock dependencies
    const scanner = new InboxScanner(
      { getClient: () => ({}) }, // authClient
      {}, // geminiClient
      {}, // store
      'user_123' // userId
    );

    // Manually set properties used by buildContactMap
    scanner.userEmail = 'boss@riveraconsulting.example';
    scanner.userDomain = 'riveraconsulting.example';

    const mockHeaders = [
      // Internal contact
      {
        from: 'Employee <employee@riveraconsulting.example>',
        to: 'boss@riveraconsulting.example',
        subject: 'Weekly Report',
        date: '2026-06-01T12:00:00.000Z'
      },
      // Newsletter (no sent messages, received > 5)
      {
        from: 'Newsletter <digest@tldr.tech>',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 1',
        date: '2026-06-01T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 2',
        date: '2026-06-02T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 3',
        date: '2026-06-03T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 4',
        date: '2026-06-04T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 5',
        date: '2026-06-05T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@riveraconsulting.example',
        subject: 'TLDR Tech Digest 6',
        date: '2026-06-06T08:00:00.000Z'
      },
      // Client (sent > 3, received > 3)
      {
        from: 'client@partner.com',
        to: 'boss@riveraconsulting.example',
        subject: 'Let\'s collaborate',
        date: '2026-06-01T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@riveraconsulting.example',
        subject: 'NDA review',
        date: '2026-06-02T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@riveraconsulting.example',
        subject: 'SOW questions',
        date: '2026-06-03T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@riveraconsulting.example',
        subject: 'SOW signed',
        date: '2026-06-04T10:00:00.000Z'
      },
      {
        from: 'boss@riveraconsulting.example',
        to: 'client@partner.com',
        subject: 'Re: Let\'s collaborate',
        date: '2026-06-01T11:00:00.000Z'
      },
      {
        from: 'boss@riveraconsulting.example',
        to: 'client@partner.com',
        subject: 'Re: NDA review',
        date: '2026-06-02T11:00:00.000Z'
      },
      {
        from: 'boss@riveraconsulting.example',
        to: 'client@partner.com',
        subject: 'Re: SOW questions',
        date: '2026-06-03T11:00:00.000Z'
      },
      {
        from: 'boss@riveraconsulting.example',
        to: 'client@partner.com',
        subject: 'Re: SOW signed',
        date: '2026-06-04T11:00:00.000Z'
      },
      // Lead (total count > 1, but doesn't meet Client criteria)
      {
        from: 'lead@prospect.com',
        to: 'boss@riveraconsulting.example',
        subject: 'Intro Inquiry',
        date: '2026-06-01T09:00:00.000Z'
      },
      {
        from: 'boss@riveraconsulting.example',
        to: 'lead@prospect.com',
        subject: 'Re: Intro Inquiry',
        date: '2026-06-01T09:30:00.000Z'
      },
      // Unknown (only 1 message total)
      {
        from: 'stranger@unknown.com',
        to: 'boss@riveraconsulting.example',
        subject: 'Quick question',
        date: '2026-06-01T09:00:00.000Z'
      }
    ];

    const contactMap = scanner.buildContactMap(mockHeaders);

    // Verify employee relationship
    expect(contactMap['employee@riveraconsulting.example']).toBeDefined();
    expect(contactMap['employee@riveraconsulting.example'].inferredRelationship).toBe('internal');

    // Verify newsletter relationship
    expect(contactMap['digest@tldr.tech']).toBeDefined();
    expect(contactMap['digest@tldr.tech'].inferredRelationship).toBe('newsletter');
    expect(contactMap['digest@tldr.tech'].sentCount).toBe(0);
    expect(contactMap['digest@tldr.tech'].receivedCount).toBe(6);

    // Verify client relationship
    expect(contactMap['client@partner.com']).toBeDefined();
    expect(contactMap['client@partner.com'].inferredRelationship).toBe('client');
    expect(contactMap['client@partner.com'].sentCount).toBe(4);
    expect(contactMap['client@partner.com'].receivedCount).toBe(4);

    // Verify lead relationship
    expect(contactMap['lead@prospect.com']).toBeDefined();
    expect(contactMap['lead@prospect.com'].inferredRelationship).toBe('lead');
    expect(contactMap['lead@prospect.com'].sentCount).toBe(1);
    expect(contactMap['lead@prospect.com'].receivedCount).toBe(1);

    // Verify unknown relationship
    expect(contactMap['stranger@unknown.com']).toBeDefined();
    expect(contactMap['stranger@unknown.com'].inferredRelationship).toBe('unknown');
    expect(contactMap['stranger@unknown.com'].messageCount).toBe(1);
  });
});

describe('InboxScanner - business-context inference (hosted: once per account)', () => {
  /** A scanner whose Gmail reads are stubbed, so only the inference step runs. */
  const scannerFor = (store, ai, options) => {
    const scanner = new InboxScanner({ getClient: () => ({}) }, ai, store, 'user_123', options);
    scanner.gmail = { users: { getProfile: vi.fn().mockResolvedValue({ data: { emailAddress: 'me@x.com' } }) } };
    scanner.fetchMessageHeaders = vi.fn().mockResolvedValue([]);
    scanner.fetchSampleMessages = vi.fn().mockResolvedValue(['hello']);
    return scanner;
  };
  const makeStore = () => {
    let claimed = false;
    return {
      saveClient: vi.fn().mockResolvedValue(undefined),
      getClient: vi.fn().mockResolvedValue({ businessContext: null }),
      claimOnboardingInference: vi.fn().mockImplementation(async () => (claimed ? false : (claimed = true))),
    };
  };

  it('runs the inference the first time and not on a second scan of the same account', async () => {
    const store = makeStore();
    const ai = { inferBusinessContext: vi.fn().mockResolvedValue({ businessDescription: 'd', role: 'r', confidenceScore: 'HIGH' }) };

    await scannerFor(store, ai, { enforceAllowance: true }).runFullScan();
    await scannerFor(store, ai, { enforceAllowance: true }).runFullScan();

    expect(ai.inferBusinessContext).toHaveBeenCalledTimes(1);
    expect(store.saveClient).toHaveBeenLastCalledWith('user_123', expect.objectContaining({ scanStatus: 'complete' }));
  });

  it('self-hosted: every scan infers, and the claim is never asked', async () => {
    const store = makeStore();
    const ai = { inferBusinessContext: vi.fn().mockResolvedValue({ businessDescription: 'd', role: 'r', confidenceScore: 'HIGH' }) };

    await scannerFor(store, ai).runFullScan();
    await scannerFor(store, ai).runFullScan();

    expect(ai.inferBusinessContext).toHaveBeenCalledTimes(2);
    expect(store.claimOnboardingInference).not.toHaveBeenCalled();
  });
});

describe('InboxScanner - Gmail quota', () => {
  it("uses little more than half of a user's 6,000 units a minute, so drafting can start right after", async () => {
    let units = 0;
    const gmail = {
      users: {
        getProfile: async () => (units += 1, { data: { emailAddress: 'me@x.com' } }),
        messages: {
          list: async ({ maxResults }) => (units += 5, { data: { messages: Array.from({ length: maxResults }, (_, i) => ({ id: `m${i}` })) } }),
          get: async ({ id, format }) => {
            units += format === 'full' ? 60 : 20;
            return { data: { id, threadId: id, payload: { headers: [{ name: 'From', value: 'a@b.com' }], body: { data: 'aGk=' } } } };
          },
        },
      },
    };
    const store = { saveClient: async () => {}, getClient: async () => ({}) };
    const ai = { inferBusinessContext: vi.fn(async () => ({})) };

    await new InboxScanner(null, ai, store, 'me@x.com', { gmail }).runFullScan();

    expect(ai.inferBusinessContext.mock.calls[0][0]).toHaveLength(20);
    expect(units).toBeLessThan(3300);
  });
});
