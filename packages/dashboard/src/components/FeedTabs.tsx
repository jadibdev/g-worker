import { FEED_TABS, type FeedCard, type FeedTab, type FeedTracking } from '../lib/feedTabs';
import styles from '../styles/components/feed-tabs.module.css';

const LABELS: Record<FeedTab, string> = {
  needs_attention: 'Needs Attention',
  drafts_ready: 'Drafts Ready',
  completed: 'Completed',
};

const MOVED: Record<FeedTab, string> = {
  needs_attention: 'G-worker has a question for you.',
  drafts_ready: 'Your draft is ready.',
  completed: 'Sent.',
};

/** The feed's tabs with how many cards each holds, highlighted where something new arrived, and where a card just went. */
export default function FeedTabs({
  cards,
  active,
  tracking,
  onOpen,
}: {
  cards: FeedCard[];
  active: FeedTab;
  tracking: Pick<FeedTracking, 'unseen' | 'movedTo'>;
  onOpen: (tab: FeedTab) => void;
}) {
  const { unseen, movedTo } = tracking;
  return (
    <>
      <div className={styles.tabs}>
        {FEED_TABS.map((tab) => {
          const count = cards.filter((card) => card.tab === tab).length;
          const isNew = unseen.includes(tab);
          return (
            <button key={tab} type="button" className={`${styles.tab} ${tab === active ? styles.active : ''}`} aria-pressed={tab === active} onClick={() => onOpen(tab)}>
              {LABELS[tab]}
              {count > 0 && <span className={`${styles.count} ${isNew ? styles.new : ''}`}>{count}{isNew && <span className={styles.srOnly}> new</span>}</span>}
            </button>
          );
        })}
      </div>
      <div role="status">
        {movedTo && (
          <p className={styles.moved}>
            {MOVED[movedTo]}{' '}
            <button type="button" className={styles.link} onClick={() => onOpen(movedTo)}>View it in {LABELS[movedTo]}</button>
          </p>
        )}
      </div>
    </>
  );
}
