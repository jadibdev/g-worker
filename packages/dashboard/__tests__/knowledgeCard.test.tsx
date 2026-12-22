import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import KnowledgeCard from '../src/components/KnowledgeCard';
import { contextFromForm, contextToForm } from '../src/lib/businessContext';

describe('KnowledgeCard', () => {
  it('shows what was learned, and says so where nothing is known', () => {
    const html = renderToStaticMarkup(
      <KnowledgeCard context={{ source: 'auto-inferred', businessName: 'HonestFit', businessDescription: 'Unknown', commonTopics: ['Jobs', 'GitHub'] }} onSave={async () => {}} />,
    );
    expect(html).toContain('Learned from your recent email');
    expect(html).toContain('HonestFit');
    expect(html).toContain('<li>Jobs</li><li>GitHub</li>');
    expect(html).not.toContain('Unknown');
    expect(html).toContain('Not known yet');
  });

  it('a form that is saved unchanged keeps every field', () => {
    const context = {
      source: 'user-confirmed', businessName: 'Oasis', role: 'Owner', industry: 'HVAC', businessDescription: 'Repairs.',
      signOff: 'Best,\nDana', commonTopics: ['AC', 'Heat'], keyInstructions: ['No weekends.'],
    };
    expect(contextFromForm(contextToForm(context))).toEqual(context);
  });
});
