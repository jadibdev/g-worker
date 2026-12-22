'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { BusinessContext, ContextForm } from '../data/types';
import { CONTEXT_LIMITS, CONTEXT_LISTS, contextToForm } from '../lib/businessContext';
import SettingsCard from './SettingsCard';
import styles from '../styles/components/knowledge-card.module.css';

const FIELDS: { id: keyof ContextForm; label: string; hint?: string; rows?: number }[] = [
  { id: 'businessDescription', label: 'About you', hint: 'What you do, who you work with and what you offer.', rows: 4 },
  { id: 'businessName', label: 'Business or project' },
  { id: 'role', label: 'Your role' },
  { id: 'industry', label: 'Industry' },
  { id: 'commonTopics', label: 'Topics that come up', hint: 'One per line.', rows: 4 },
  { id: 'keyInstructions', label: 'Keep in mind when writing', hint: 'One per line. For example: I only take on new projects from March.', rows: 5 },
  { id: 'signOff', label: 'How you sign off', rows: 2 },
];

/** What G-worker learned about the user from their email, theirs to correct and add to. */
export default function KnowledgeCard({
  context,
  onSave,
}: {
  context: BusinessContext | null | undefined;
  onSave: (form: ContextForm) => Promise<void>;
}) {
  // The edited copy, separate from `context`: the page re-reads its data while the user types.
  const [form, setForm] = useState<ContextForm | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const known = contextToForm(context);
  const saving = status === 'saving';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setStatus('saving');
    try {
      await onSave(form);
      setForm(null);
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  };

  const intro =
    context?.source === 'user-confirmed'
      ? 'G-worker uses this to spot the emails that matter to you and to write replies.'
      : 'Learned from your recent email. G-worker uses it to spot the emails that matter to you and to write replies, so correct anything that is wrong.';

  return (
    <SettingsCard title="WHAT G-WORKER KNOWS ABOUT YOU" subText={intro}>
      {form ? (
        <form className={styles.form} onSubmit={save}>
          {FIELDS.map(({ id, label, hint, rows }) => {
            const field = {
              id: `knowledge-${id}`,
              className: styles.input,
              value: form[id],
              maxLength: CONTEXT_LIMITS[id],
              disabled: saving,
              'aria-describedby': hint ? `knowledge-${id}-hint` : undefined,
              onChange: (e: { target: { value: string } }) => setForm({ ...form, [id]: e.target.value }),
            };
            return (
              <div key={id} className={styles.field}>
                <label className={styles.label} htmlFor={field.id}>{label}</label>
                {hint && <span id={`${field.id}-hint`} className={styles.hint}>{hint}</span>}
                {rows ? <textarea rows={rows} {...field} /> : <input type="text" {...field} />}
              </div>
            );
          })}
          {status === 'failed' && <p className={styles.error} role="alert">Could not save your changes. Please try again.</p>}
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" className={styles.secondary} disabled={saving} onClick={() => { setForm(null); setStatus('idle'); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <dl className={styles.facts}>
            {FIELDS.map(({ id, label }) => (
              <div key={id} className={styles.field}>
                <dt className={styles.label}>{label}</dt>
                <dd className={known[id] ? styles.value : styles.empty}>
                  {!known[id] ? 'Not known yet' : CONTEXT_LISTS.includes(id) ? (
                    <ul className={styles.list}>{known[id].split('\n').map((item, i) => <li key={i}>{item}</li>)}</ul>
                  ) : known[id]}
                </dd>
              </div>
            ))}
          </dl>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => { setForm(known); setStatus('idle'); }}>Edit or add details</button>
            {status === 'saved' && <span className={styles.hint} role="status">Saved. New drafts will use this.</span>}
          </div>
        </>
      )}
    </SettingsCard>
  );
}
