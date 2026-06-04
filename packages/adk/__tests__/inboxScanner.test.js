import { describe, it, expect } from 'vitest';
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
    scanner.userEmail = 'boss@plaintextops.com';
    scanner.userDomain = 'plaintextops.com';

    const mockHeaders = [
      // Internal contact
      {
        from: 'Employee <employee@plaintextops.com>',
        to: 'boss@plaintextops.com',
        subject: 'Weekly Report',
        date: '2026-06-01T12:00:00.000Z'
      },
      // Newsletter (no sent messages, received > 5)
      {
        from: 'Newsletter <digest@tldr.tech>',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 1',
        date: '2026-06-01T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 2',
        date: '2026-06-02T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 3',
        date: '2026-06-03T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 4',
        date: '2026-06-04T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 5',
        date: '2026-06-05T08:00:00.000Z'
      },
      {
        from: 'digest@tldr.tech',
        to: 'boss@plaintextops.com',
        subject: 'TLDR Tech Digest 6',
        date: '2026-06-06T08:00:00.000Z'
      },
      // Client (sent > 3, received > 3)
      {
        from: 'client@partner.com',
        to: 'boss@plaintextops.com',
        subject: 'Let\'s collaborate',
        date: '2026-06-01T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@plaintextops.com',
        subject: 'NDA review',
        date: '2026-06-02T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@plaintextops.com',
        subject: 'SOW questions',
        date: '2026-06-03T10:00:00.000Z'
      },
      {
        from: 'client@partner.com',
        to: 'boss@plaintextops.com',
        subject: 'SOW signed',
        date: '2026-06-04T10:00:00.000Z'
      },
      {
        from: 'boss@plaintextops.com',
        to: 'client@partner.com',
        subject: 'Re: Let\'s collaborate',
        date: '2026-06-01T11:00:00.000Z'
      },
      {
        from: 'boss@plaintextops.com',
        to: 'client@partner.com',
        subject: 'Re: NDA review',
        date: '2026-06-02T11:00:00.000Z'
      },
      {
        from: 'boss@plaintextops.com',
        to: 'client@partner.com',
        subject: 'Re: SOW questions',
        date: '2026-06-03T11:00:00.000Z'
      },
      {
        from: 'boss@plaintextops.com',
        to: 'client@partner.com',
        subject: 'Re: SOW signed',
        date: '2026-06-04T11:00:00.000Z'
      },
      // Lead (total count > 1, but doesn't meet Client criteria)
      {
        from: 'lead@prospect.com',
        to: 'boss@plaintextops.com',
        subject: 'Intro Inquiry',
        date: '2026-06-01T09:00:00.000Z'
      },
      {
        from: 'boss@plaintextops.com',
        to: 'lead@prospect.com',
        subject: 'Re: Intro Inquiry',
        date: '2026-06-01T09:30:00.000Z'
      },
      // Unknown (only 1 message total)
      {
        from: 'stranger@unknown.com',
        to: 'boss@plaintextops.com',
        subject: 'Quick question',
        date: '2026-06-01T09:00:00.000Z'
      }
    ];

    const contactMap = scanner.buildContactMap(mockHeaders);

    // Verify employee relationship
    expect(contactMap['employee@plaintextops.com']).toBeDefined();
    expect(contactMap['employee@plaintextops.com'].inferredRelationship).toBe('internal');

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
