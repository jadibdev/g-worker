import { describe, it, expect } from 'vitest';
import { PromptAssembler } from '../src/context/promptAssembler.js';

describe('PromptAssembler', () => {
  it('correctly interpolates workerIdentity template and structures prompt sections', () => {
    const params = {
      userName: 'Alice',
      businessContext: {
        businessName: 'AliceConsulting',
        businessDescription: 'Strategic consulting for SaaS startups.',
        industry: 'Tech Consulting',
        role: 'Principal Consultant',
        signOff: 'Best, Alice',
        keyInstructions: [
          'Never agree to weekend meetings.',
          'Always link to case study.'
        ]
      },
      contact: {
        name: 'Bob Smith',
        email: 'bob@startup.io',
        inferredRelationship: 'lead',
        messageCount: 3,
        lastSubject: 'Inquiry about rates'
      },
      learnedRules: [
        { rule: 'Avoid discussing pricing in the first email.' }
      ],
      email: {
        sender: 'Bob Smith <bob@startup.io>',
        subject: 'Let\'s collaborate on marketing',
        body: 'Hi Alice, would love to hear your thoughts on SaaS marketing.'
      },
      tone: 'Professional & Warm',
      allowedCategories: 'LEAD, SUPPORT, INQUIRY',
      cabinet: [
        { name: 'SOW_Template.pdf', type: 'Proposal', description: 'Standard SOW agreement.' }
      ],
      representationMode: 'consultant'
    };

    const prompt = PromptAssembler.assemble(params);

    // Verify identity template substitutions
    expect(prompt).toContain('Alice');
    expect(prompt).toContain('AliceConsulting');
    expect(prompt).toContain('Tech Consulting');
    expect(prompt).toContain('consultant');

    // Verify business context section
    expect(prompt).toContain('Strategic consulting for SaaS startups.');
    expect(prompt).toContain('Role: Principal Consultant');
    expect(prompt).toContain('Sign off as: "Best, Alice"');
    expect(prompt).toContain('- Never agree to weekend meetings.');
    expect(prompt).toContain('- Always link to case study.');

    // Verify relationship context section
    expect(prompt).toContain('Sender: Bob Smith (bob@startup.io)');
    expect(prompt).toContain('Relationship: lead');
    expect(prompt).toContain('Previous conversations: 3');
    expect(prompt).toContain('Last topic: Inquiry about rates');

    // Verify learned rules section
    expect(prompt).toContain('- Avoid discussing pricing in the first email.');

    // Verify cabinet section
    expect(prompt).toContain('- SOW_Template.pdf (Type: Proposal, Description: Standard SOW agreement.)');

    // Verify email details
    expect(prompt).toContain('From: Bob Smith <bob@startup.io>');
    expect(prompt).toContain('Subject: Let\'s collaborate on marketing');
    expect(prompt).toContain('Hi Alice, would love to hear your thoughts on SaaS marketing.');
  });
});
