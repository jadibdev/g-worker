import Link from 'next/link';
import styles from '../styles/pages/landing.module.css';

const DEMO_URL = 'https://gworker-demo.vercel.app';
const REPO_URL = 'https://github.com/jadibdev/g-worker';

/** The hosted site's signed-out home. Try G-worker opens the dashboard, where the visitor signs in. */
export default function Landing({ tryHref = '/start' }: { tryHref?: string }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brand}>
            <svg viewBox="0 0 100 100" width="28" height="28" className={styles.brandLogo} aria-hidden="true">
              <rect width="100" height="100" rx="22" fill="#1C2024" />
              <path d="M70 33 A25 25 0 1 0 75 52 H54" fill="none" stroke="#fff" strokeWidth="12" />
            </svg>
            G-worker
          </Link>
          <div className={styles.status}>
            <span className={styles.statusDot}></span>
            G-worker / Free to try
          </div>
        </div>
      </header>

      <section className={styles.opening}>
        <div className={styles.openingInner}>
          <div className={styles.openingCopy}>
            <div className={styles.eyebrow}>G-WORKER FOR GMAIL</div>
            <h1 className={styles.headline}>Finally, a worker for your Gmail.</h1>
            <p className={styles.description}>
              G-worker handles your Gmail inbox—triaging incoming email, drafting contextually accurate responses, and
              attaching the right documents. Nothing sends without your approval.
            </p>
            <div className={styles.ctaRow}>
              <a href={tryHref} className={styles.cta}>Try G-worker</a>
              <a href={DEMO_URL} className={styles.demoLink}>See the demo, no sign-in</a>
            </div>
            <p className={styles.ctaNote}>
              Free to try, nothing to install. Google will warn that it hasn&apos;t verified G-worker; that&apos;s expected.
            </p>
          </div>

          <div className={styles.openingPreview}>
            <div className={styles.previewCard}>
              <div className={styles.previewHeader}>
                <span className={styles.previewTitle}>G-worker</span>
                <span className={styles.previewQueue}>01 IN QUEUE</span>
              </div>

              <div className={styles.pEmail}>
                <div className={styles.pMeta}>FROM: ALEX@RIVERMILL.EXAMPLE</div>
                <div className={styles.pBody}>Can you send over the revised proposal?</div>
              </div>

              <div className={styles.pDivider}>
                <span className={styles.pDividerLabel}>G-WORKER IS PREPARING THE WORK</span>
              </div>

              <div className={styles.pContext}>
                <div className={styles.pContextLabel}>02 CONTEXT FOUND</div>
                <div className={styles.pContextBody}>Proposal v3 &middot; Pricing notes &middot; Last thread &middot; Attachment ready</div>
              </div>

              <div className={styles.pDraft}>
                <div className={styles.pDraftLabel}>03 DRAFT PREPARED</div>
                <div className={styles.pDraftHeader}>
                  <div className={styles.pDraftTo}>TO Alex at Rivermill</div>
                  <div className={styles.pDraftSubject}>SUBJECT Revised proposal</div>
                </div>
                <div className={styles.pDraftDivider}></div>
                <div className={styles.pDraftContent}>
                  <p>Hi Alex,</p>
                  <p>Absolutely—I’ve attached the revised proposal with the updated pricing we discussed.</p>
                  <p>Let me know if you’d like to walk through the changes together.</p>
                  <p>Best,<br />Your team</p>
                </div>
                <div className={styles.pAttachment}>
                  <span className={styles.pAttLabel}>ATTACHED</span> Revised proposal &middot; PDF
                </div>
              </div>

              <div className={styles.pApproval}>AWAITING YOUR APPROVAL — NOTHING SENDS WITHOUT YOU</div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.trust}>
        <div className={styles.trustInner}>
          <div className={styles.trustItem}>Never sends without approval</div>
          <div className={styles.trustItem}>Your data stays until you delete it</div>
          <div className={styles.trustItem}>Open source: self-host it with your own model</div>
        </div>
      </section>

      <section className={styles.how}>
        <div className={styles.howInner}>
          <div className={styles.howHeader}>
            <div className={styles.howEyebrow}>A MORE USEFUL INBOX</div>
            <h2 className={styles.howHeadline}>G-worker does the groundwork. You make the call.</h2>
          </div>
          <div className={styles.howCards}>
            <div className={styles.hCard}>
              <div className={styles.hLabel}>01 / UNDERSTAND</div>
              <h3 className={styles.hTitle}>Your inbox gets triaged.</h3>
              <p className={styles.hDesc}>G-worker handles incoming Gmail and identifies the messages that need a response from your team.</p>
            </div>
            <div className={styles.hCard}>
              <div className={styles.hLabel}>02 / PREPARE</div>
              <h3 className={styles.hTitle}>The right reply takes shape.</h3>
              <p className={styles.hDesc}>Using your business context and the documents in its Cabinet, G-worker drafts an accurate response and attaches the relevant files. A second model pass checks each draft G-worker writes on its own before it reaches Gmail.</p>
            </div>
            <div className={styles.hCard}>
              <div className={styles.hLabel}>03 / APPROVE</div>
              <h3 className={styles.hTitle}>Nothing sends without you.</h3>
              <p className={styles.hDesc}>Review the draft and attachments, then click Approve &amp; Send. When G-worker is missing context, it asks you on an Amber card instead of guessing, and “Why?” shows how it decided.</p>
            </div>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <p>G-worker. Free to try, and <a href={REPO_URL}>open source</a>.</p>
          <p>Not affiliated with Google. Gmail is a trademark of Google LLC.</p>
        </div>
      </footer>
    </div>
  );
}
