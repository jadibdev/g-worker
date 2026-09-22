import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { ClientStore } from '@plaintextops/adk';

const store = new ClientStore();

export async function POST(req: Request) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string || 'dummy_key', {
    apiVersion: '2023-10-16' as any,
  });

  const signature = req.headers.get('stripe-signature');
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.error('Missing STRIPE_WEBHOOK_SECRET');
    // For local testing without a webhook secret, we could bypass signature validation,
    // but the prompt asked to "write it properly using process.env.STRIPE_WEBHOOK_SECRET".
    return NextResponse.json({ error: 'Missing webhook secret' }, { status: 500 });
  }

  let event: Stripe.Event;

  try {
    const rawBody = await req.text();
    event = stripe.webhooks.constructEvent(rawBody, signature as string, webhookSecret);
  } catch (err: any) {
    console.error(`Webhook signature verification failed: ${err.message}`);
    return NextResponse.json({ error: 'Webhook Error' }, { status: 400 });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const clientId = session.client_reference_id;

    if (clientId) {
      await store.saveClient(clientId, { 
        status: 'hired',
        stripeCustomerId: session.customer as string,
        stripeSubscriptionId: session.subscription as string
      });
      console.log(`Updated client ${clientId} status to hired`);
    } else {
      console.warn('Checkout session completed, but no client_reference_id found.');
    }
  } else if (event.type === 'customer.subscription.deleted') {
    const subscription = event.data.object as Stripe.Subscription;
    const customerId = subscription.customer as string;
    
    // Find client by Stripe customer ID
    const client = await store.getClientByStripeCustomerId(customerId);
    if (client) {
      // Revert status to approved (trial expired state since they likely have > 50 drafts)
      await store.saveClient(client.id, {
        status: 'approved',
        stripeSubscriptionId: null // Clear subscription ID
      });
      console.log(`Updated client ${client.id} status to approved (subscription deleted)`);
    } else {
      console.warn(`Subscription deleted for customer ${customerId}, but no matching client found.`);
    }
  }

  return NextResponse.json({ received: true });
}
