import { vi, describe, it, expect, beforeEach } from 'vitest';
import { ClientStore } from '../src/store/clientStore.js';

const { mockDocRef, mockCollectionRef } = vi.hoisted(() => {
  const mockDocRef = {
    get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    set: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    update: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    delete: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    collection: vi.fn()
  };
  const mockCollectionRef = {
    doc: vi.fn().mockReturnValue(mockDocRef),
    get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
  };
  mockDocRef.collection.mockImplementation(() => mockCollectionRef);
  return { mockDocRef, mockCollectionRef };
});
/*
  get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
  set: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
  update: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
  delete: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
  collection: vi.fn()
};

const mockCollectionRef = {
  doc: vi.fn().mockReturnValue(mockDocRef),
  get: vi.fn().mockRejectedValue(new Error('Firestore Connection Error')),
  orderBy: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  where: vi.fn().mockReturnThis(),
};

mockDocRef.collection.mockImplementation(() => mockCollectionRef);

*/
// Mock Firestore to simulate database downtime and query results
vi.mock('@google-cloud/firestore', () => {
  return {
    Firestore: class {
      collection() {
        return mockCollectionRef;
      }
    }
  };
});

describe('ClientStore - Silent Failures', () => {
  beforeEach(() => {
    mockDocRef.get.mockRejectedValue(new Error('Firestore Connection Error'));
    mockDocRef.set.mockRejectedValue(new Error('Firestore Connection Error'));
    mockDocRef.update.mockRejectedValue(new Error('Firestore Connection Error'));
    mockDocRef.delete.mockRejectedValue(new Error('Firestore Connection Error'));
    mockCollectionRef.get.mockRejectedValue(new Error('Firestore Connection Error'));
  });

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

describe('ClientStore - Three Allowlists Sync (Launch Gates)', () => {
  it('getActiveClients strictly filters out users where status !== "approved", even if workerActive and refreshToken are true', async () => {
    const mockClients = [
      {
        id: 'approved_user',
        data: () => ({
          workerActive: true,
          refreshToken: 'refresh_tok_1',
          status: 'approved',
          email: 'approved@example.com'
        })
      },
      {
        id: 'pending_user',
        data: () => ({
          workerActive: true,
          refreshToken: 'refresh_tok_2',
          status: 'pending_approval',
          email: 'pending@example.com'
        })
      },
      {
        id: 'rejected_user',
        data: () => ({
          workerActive: true,
          refreshToken: 'refresh_tok_3',
          status: 'rejected',
          email: 'rejected@example.com'
        })
      },
      {
        id: 'unset_status_user',
        data: () => ({
          workerActive: true,
          refreshToken: 'refresh_tok_4',
          email: 'unset@example.com'
        })
      }
    ];

    mockCollectionRef.get.mockResolvedValueOnce({
      docs: mockClients
    });

    const store = new ClientStore();
    const activeClients = await store.getActiveClients();

    expect(activeClients).toHaveLength(1);
    expect(activeClients[0].id).toBe('approved_user');
    expect(activeClients[0].status).toBe('approved');
    expect(activeClients.some(c => c.id === 'pending_user')).toBe(false);
    expect(activeClients.some(c => c.id === 'rejected_user')).toBe(false);
    expect(activeClients.some(c => c.id === 'unset_status_user')).toBe(false);
  });
});
