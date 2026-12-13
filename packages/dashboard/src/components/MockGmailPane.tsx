import styles from '../styles/components/mock-gmail.module.css';
import type { DashboardActivity } from '../data/types';
import { findSentActivity } from '../lib/threadDraft';

const fileName = (a: NonNullable<DashboardActivity['attachments']>[number]) => (typeof a === 'string' ? a : a.filename);

/** The demo's stand-in for Gmail's Sent folder: what Approve & Send would have sent. Nothing was. */
export default function MockGmailPane({ activities }: { activities: DashboardActivity[] }) {
  const sent = activities
    .filter(a => findSentActivity([a]))
    .sort((a, b) => String(b.sentAt ?? '').localeCompare(String(a.sentAt ?? '')));

  return (
    <section className={styles.pane} aria-label="Mock Gmail, Sent">
      <header className={styles.header}>
        <span className={styles.title}>Mock Gmail · Sent</span>
        <span className={styles.note}>Simulated: in the demo, Approve &amp; Send sends nothing.</span>
      </header>
      {sent.length === 0 ? (
        <p className={styles.empty}>Nothing sent yet. Approve a draft under &ldquo;Drafts ready&rdquo; and it appears here.</p>
      ) : (
        <ul className={styles.list}>
          {sent.map(a => (
            <li key={a.id} className={styles.message}>
              <div className={styles.meta}>
                <span>To: {a.sender}</span>
                {a.sentAt && <span>{new Date(a.sentAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</span>}
              </div>
              <div className={styles.subject}>Re: {a.subject}</div>
              <pre className={styles.body}>{a.draftBody}</pre>
              {a.attachments && a.attachments.length > 0 && (
                <div className={styles.attachments}>
                  {a.attachments.map(fileName).map(name => (
                    <span key={name} className={styles.attachment}>📎 {name}</span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
