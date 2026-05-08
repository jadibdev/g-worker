import { useState } from 'react';
import styles from '../styles/components/access-request-card.module.css';

interface AccessRequestCardProps {
  status?: 'pending_approval' | 'approved';
  onEmailSubmit: (email: string) => Promise<void>;
}

export default function AccessRequestCard({ status, onEmailSubmit }: AccessRequestCardProps) {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isPending = status === 'pending_approval';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || isPending) return;
    
    setIsSubmitting(true);
    try {
      await onEmailSubmit(email);
    } catch (err) {
      console.error("Failed to submit access request:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={styles.card}>
      <h3 className={styles.title}>
        {isPending ? "Access Request Pending" : "Foundational Worker"}
      </h3>
      <p className={styles.body}>
        {isPending 
          ? "We've received your request! We manually approve each worker to ensure secure Gmail connectivity. We'll notify you once your access is granted."
          : "Sign-in is currently restricted to approved businesses. Enter your Gmail address below to request access to The Foundational Worker."}
      </p>

      {!isPending ? (
        <form className={styles.form} onSubmit={handleSubmit}>
          <input 
            type="email" 
            placeholder="your-gmail@gmail.com" 
            className={styles.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={isSubmitting}
          />
          <button 
            type="submit" 
            className={styles.submitBtn}
            disabled={isSubmitting}
          >
            {isSubmitting ? "Sending..." : "Contact Worker"}
          </button>
        </form>
      ) : (
        <div className={styles.pendingStatus}>
          <span className={styles.pendingDot}></span>
          <span className={styles.pendingText}>Waiting for worker access...</span>
        </div>
      )}
    </div>
  );
}
