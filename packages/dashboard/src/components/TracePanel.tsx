import { useId, useMemo, useState } from 'react';
import styles from '../styles/components/trace-panel.module.css';
import { parseTrace } from '../lib/trace';
import type { TraceStepView, TraceView } from '../lib/trace';

const ACTIONS: Record<string, string> = {
  draft: 'Drafted a reply',
  amber: 'Asked you for context',
  ignore: 'Ignored the email',
};

const yesNo = (value: boolean | undefined) => (value === undefined ? undefined : value ? 'Yes' : 'No');

function formatMs(ms: number | undefined) {
  if (ms === undefined) return undefined;
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** A label and value, or nothing when the trace doesn't have the value. */
function Field({ label, value }: { label: string; value: string | number | undefined }) {
  if (value === undefined || value === '') return null;
  return (
    <div className={styles.field}>
      <dt className={styles.label}>{label}</dt>
      <dd className={styles.value} dir="auto">{value}</dd>
    </div>
  );
}

const attemptTitle = (title: string, attempt: number | undefined) => (attempt === undefined ? title : `${title} ${attempt}`);

function describeStep(step: TraceStepView): { title: string; fields: React.ReactNode } {
  switch (step.kind) {
    case 'triage':
      return {
        title: 'Triage',
        fields: (
          <>
            <Field label="Category" value={step.output.category} />
            <Field label="Priority" value={step.output.priority} />
            <Field label="Actionable" value={yesNo(step.output.isActionable)} />
            <Field label="Sender intent" value={step.output.senderIntent} />
          </>
        ),
      };
    case 'context':
      return {
        title: 'Context',
        fields: (
          <>
            <Field label="Cabinet files" value={step.cabinetFiles.join(', ') || 'None'} />
            <Field label="Rules applied" value={step.rulesApplied} />
            <Field
              label="Prompt size"
              value={step.promptChars === undefined ? undefined : `${step.promptChars.toLocaleString('en-US')} characters`}
            />
          </>
        ),
      };
    case 'draft':
      return {
        title: attemptTitle('Draft attempt', step.attempt),
        fields: (
          <>
            <Field label="Category" value={step.output.category} />
            <Field label="Priority" value={step.output.priority} />
            <Field label="Actionable" value={yesNo(step.output.isActionable)} />
            <Field label="Confidence" value={step.output.confidenceLevel} />
            <Field label="Requirements met" value={yesNo(step.output.requirementsMet)} />
            <Field label="One-time answer" value={yesNo(step.output.isTransient)} />
            <Field label="Requirements" value={step.output.requirements.join(', ')} />
            <Field label="Missing context" value={step.output.missingContext} />
            <Field label="Attachment ids" value={step.output.attachmentIds.join(', ')} />
            <Field label="Draft text" value={step.output.draftResponse} />
          </>
        ),
      };
    case 'judge':
      return {
        title: attemptTitle('Judge attempt', step.attempt),
        fields: (
          <>
            <Field label="Cleared" value={yesNo(step.output.cleared)} />
            <Field label="Score" value={step.output.score} />
            <Field label="Critique" value={step.output.critique} />
            <Field label="Failed rubric" value={step.output.failedRubric} />
            <Field label="Retryable" value={yesNo(step.output.retryable)} />
          </>
        ),
      };
    case 'decision':
      return {
        title: 'Decision',
        fields: (
          <>
            <Field
              label="Action"
              value={step.action && Object.hasOwn(ACTIONS, step.action) ? ACTIONS[step.action] : step.action}
            />
            <Field label="Reason" value={step.reason} />
          </>
        ),
      };
    case 'unknown':
      return { title: 'Other step', fields: <Field label="Kind" value={step.name} /> };
  }
}

/** The open panel's content. Everything is rendered as text, since email senders can influence it. */
export function TraceDetails({ trace }: { trace: TraceView }) {
  return (
    <div className={styles.details}>
      {!trace.knownVersion && (
        <p className={styles.notice}>This trace uses a format this dashboard doesn&apos;t know, so parts may be missing.</p>
      )}
      <dl className={styles.fields}>
        <Field label="Fast model" value={trace.fastModel} />
        <Field label="Smart model" value={trace.smartModel} />
      </dl>
      <ol className={styles.steps}>
        {trace.steps.map((step, index) => {
          const { title, fields } = describeStep(step);
          const ms = formatMs(step.ms);
          return (
            <li key={index} className={styles.step}>
              <div className={styles.stepHeader}>
                <span className={styles.stepTitle}>{title}</span>
                {ms && <span className={styles.ms}>{ms}</span>}
              </div>
              <dl className={styles.fields}>{fields}</dl>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Collapsible "Why?" panel for a stored `activity.trace` (spec §6.3). Renders nothing without one. */
export default function TracePanel({ trace }: { trace: unknown }) {
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useId();
  const view = useMemo(() => parseTrace(trace), [trace]);
  if (!view) return null;

  return (
    <div className={styles.panel}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setIsOpen(!isOpen)}
      >
        <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span> Why?
      </button>
      <div id={panelId} hidden={!isOpen}>
        {isOpen && <TraceDetails trace={view} />}
      </div>
    </div>
  );
}
