import { vi, describe, it, expect } from 'vitest';
import { ClientStore } from '../src/store/clientStore.js';

// Mock Firestore to simulate database downtime
vi.mock('@google-cloud/firestore', () => {
  const mockDocRef = {
    get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    set: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    update: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    delete: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    collection: vi.fn().mockImplementation(() => mockCollectionRef)
  };

  const mockCollectionRef = {
    doc: vi.fn().mockReturnValue(mockDocRef),
    get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
  };

  return {
    Firestore: class {
      collection() {
        return mockCollectionRef;
      }
    }
  };
});

describe('ClientStore - Silent Failures', () => {
  it('getClientMeta returns null on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.getClientMeta('user123');
    expect(result).toBeNull();
  });

  it('getClientWithActivities returns null on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.getClientWithActivities('user123');
    expect(result).toBeNull();
  });

  it('getClientFull returns null on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.getClientFull('user123');
    expect(result).toBeNull();
  });

  it('getActiveClients returns empty array on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.getActiveClients();
    expect(result).toEqual([]);
  });

  it('getPendingClients returns empty array on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.getPendingClients();
    expect(result).toEqual([]);
  });

  it('listClients returns empty array on error and does not throw', async () => {
    const store = new ClientStore();
    const result = await store.listClients();
    expect(result).toEqual([]);
  });
});
