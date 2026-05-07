'use server';

import { ClientStore } from '@plaintextops/adk';
import { revalidatePath, unstable_noStore as noStore } from 'next/cache';

const store = new ClientStore();
const MOCK_USER_ID = "default-user"; // Single-user mock for MVP

export async function getClientData() {
  noStore(); // Ensure we always read the fresh JSON from disk
  const client = await store.getClient(MOCK_USER_ID);
  return client;
}

export async function updateWorkerStatus(active: boolean) {
  await store.saveClient(MOCK_USER_ID, { workerActive: active });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function updateTone(tone: string) {
  await store.saveClient(MOCK_USER_ID, { tone });
  revalidatePath('/settings');
}

export async function updateCategories(categories: Record<string, boolean>) {
  await store.saveClient(MOCK_USER_ID, { categories });
  revalidatePath('/settings');
}

export async function disconnectClient() {
  await store.deleteClient(MOCK_USER_ID);
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function saveBusinessContext(businessContext: any) {
  await store.saveClient(MOCK_USER_ID, { businessContext });
  revalidatePath('/');
}

export async function submitContextRule(activityId: number, rule: string) {
  const client = await store.getClient(MOCK_USER_ID);
  const learnedRules = client.learnedRules || [];
  
  learnedRules.push({
    id: `lr_${Date.now()}`,
    createdAt: new Date().toISOString(),
    rule: rule,
    source: "context_request"
  });

  await store.saveClient(MOCK_USER_ID, { learnedRules });
  
  // Also remove the activity or mark it as resolved
  const activities = client.activities || [];
  const updatedActivities = activities.filter((a: any) => a.id !== activityId);
  await store.saveClient(MOCK_USER_ID, { activities: updatedActivities });

  revalidatePath('/');
}
