import React from 'react';
import Link from 'next/link';
import Stripe from 'stripe';
import { ClientStore } from '@plaintextops/adk';
import { getUserId } from '@/lib/session';

export default async function CheckoutSuccessPage({ searchParams }: { searchParams: Promise<{ session_id?: string }> | { session_id?: string } }) {
  const params = await Promise.resolve(searchParams);
  const __session = params.session_id;
  const userId = await getUserId();
  
  let success = false;

  if (__session && userId) {
    try {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string || 'dummy_key', {
        apiVersion: '2023-10-16' as any,
      });
      const session = await stripe.checkout.sessions.retrieve(__session);
      
      // If it's a subscription, status might be 'paid' or 'no_payment_required', or simply we can check if it exists
      // The safest check for subscription is checking status
      if (session.status === 'complete' && session.client_reference_id === userId) {
        const store = new ClientStore();
        await store.saveClient(userId, { 
          status: 'hired',
          stripeCustomerId: session.customer as string,
          stripeSubscriptionId: session.subscription as string
        });
        success = true;
      }
    } catch (err) {
      console.error('Error verifying Stripe session:', err);
    }
  }

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#f9fafb',
      padding: '40px 20px',
      fontFamily: 'var(--font-mono), monospace'
    }}>
      <div style={{
        maxWidth: '480px',
        width: '100%',
        backgroundColor: 'white',
        padding: '48px 40px',
        borderRadius: '16px',
        boxShadow: '0 10px 25px rgba(0, 0, 0, 0.1)',
        textAlign: 'center'
      }}>
        <div style={{
          width: '64px',
          height: '64px',
          backgroundColor: '#10b981',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 24px auto',
          color: 'white',
          fontSize: '32px'
        }}>
          ✓
        </div>
        
        <h2 style={{
          marginTop: '0',
          marginBottom: '16px',
          fontSize: '28px',
          fontWeight: '700',
          color: '#111827'
        }}>
          Payment Successful!
        </h2>
        
        <p style={{
          marginTop: '0',
          marginBottom: '32px',
          fontSize: '16px',
          lineHeight: '1.6',
          color: '#4b5563'
        }}>
          Thank you for upgrading. Your G-Worker has successfully transitioned to full-time deployment and will now process unlimited emails.
        </p>
        
        <Link 
          href="/" 
          style={{
            display: 'inline-block',
            width: '100%',
            padding: '14px 24px',
            backgroundColor: '#111827',
            color: 'white',
            textDecoration: 'none',
            borderRadius: '8px',
            fontWeight: '600',
            fontSize: '16px',
            transition: 'opacity 0.2s'
          }}
        >
          Return to Dashboard
        </Link>
      </div>
    </div>
  );
}

