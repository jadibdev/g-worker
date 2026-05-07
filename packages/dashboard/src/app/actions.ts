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
