import type { BusinessContext, ContextForm } from '../data/types';

/** What the user can see and change, and the longest text each field takes (for a list, all of its lines together). */
export const CONTEXT_LIMITS = {
  businessName: 120,
  role: 300,
  industry: 200,
  businessDescription: 2000,
  signOff: 300,
  commonTopics: 1500,
  keyInstructions: 3000,
} satisfies Record<keyof ContextForm, number>;

type ContextField = keyof ContextForm;

export const CONTEXT_LISTS: readonly ContextField[] = ['commonTopics', 'keyInstructions'];
const FIELDS = Object.keys(CONTEXT_LIMITS) as ContextField[];

/** What the model leaves behind when it could not tell. */
const isPlaceholder = (text: string) => /^(unknown|n\/a|none|null|undefined)$/i.test(text);

export function contextToForm(context: BusinessContext | null | undefined): ContextForm {
  const text = (field: ContextField) => {
    const value = context?.[field];
    if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').join('\n');
    return typeof value === 'string' && !isPlaceholder(value.trim()) ? value : '';
  };
  return Object.fromEntries(FIELDS.map((field) => [field, text(field)])) as ContextForm;
}

/**
 * The context to store, from a form the user saved. The browser sends it, so
 * the server runs this too: only the known fields, as text, within the limits.
 * `user-confirmed` keeps a later inbox scan from overwriting it.
 */
export function contextFromForm(form: Partial<Record<string, unknown>> | null | undefined): BusinessContext {
  const context: Record<string, unknown> = { source: 'user-confirmed' };
  for (const field of FIELDS) {
    const value = form?.[field];
    const text = typeof value === 'string' ? value.slice(0, CONTEXT_LIMITS[field]).trim() : '';
    context[field] = CONTEXT_LISTS.includes(field) ? text.split('\n').map((line) => line.trim()).filter(Boolean) : text;
  }
  return context;
}
