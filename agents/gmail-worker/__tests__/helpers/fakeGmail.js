import { vi } from 'vitest';

/**
 * In-memory stand-in for the parts of the Gmail API the worker uses. Every
 * method is a `vi.fn` so tests can count calls or inject failures.
 *
 * Mailbox model: each delivered message gets the next history id and a
 * `messagesAdded` history record. `history.list` returns records after
 * `startHistoryId`, `pageSize` at a time, and 404s for a start below
 * `minHistoryId` (an expired history id).
 */
export function createFakeGmail({ pageSize = 100 } = {}) {
  const state = {
    historyId: 100,
    minHistoryId: 0,
    messages: new Map(),
    history: [],
    drafts: new Map(),
    nextDraft: 1,
  };

  const notFound = (what) => Object.assign(new Error(`${what} not found`), { code: 404 });

  function deliver({ id, threadId = `thread_${id}`, from = 'Lead <lead@example.com>', subject = `Subject ${id}`, labelIds = ['INBOX', 'UNREAD', 'CATEGORY_PRIMARY'] }) {
    state.historyId += 1;
    const message = {
      id,
      threadId,
      labelIds: [...labelIds],
      snippet: `Body of ${id}`,
      historyId: String(state.historyId),
      payload: { headers: [{ name: 'Subject', value: subject }, { name: 'From', value: from }] },
    };
    state.messages.set(id, message);
    state.history.push({ id: String(state.historyId), messagesAdded: [{ message: { id, threadId } }] });
    return message;
  }

  const users = {
    getProfile: vi.fn(async () => ({ data: { emailAddress: 'owner@example.com', historyId: String(state.historyId) } })),
    watch: vi.fn(async () => ({ data: { historyId: String(state.historyId), expiration: String(Date.now() + 7 * 864e5) } })),
    history: {
      list: vi.fn(async ({ startHistoryId, pageToken }) => {
        if (Number(startHistoryId) < state.minHistoryId) throw notFound('Requested entity was not found (historyId)');
        const after = state.history.filter((h) => Number(h.id) > Number(startHistoryId));
        const offset = pageToken ? Number(pageToken) : 0;
        const page = after.slice(offset, offset + pageSize);
        const next = offset + pageSize < after.length ? String(offset + pageSize) : undefined;
        return { data: { history: page, historyId: String(state.historyId), nextPageToken: next } };
      }),
    },
    messages: {
      list: vi.fn(async ({ q = '', maxResults } = {}) => {
        let unread = [...state.messages.values()].filter(
          (m) => m.labelIds.includes('INBOX') && m.labelIds.includes('UNREAD') && !m.labelIds.includes('SENT') && !m.labelIds.includes('DRAFT'),
        );
        if (q.includes('category:primary')) {
          // Like Gmail: only the Primary tab, newest first, at most maxResults.
          unread = unread.filter((m) => m.labelIds.includes('CATEGORY_PRIMARY')).reverse().slice(0, maxResults);
        }
        return { data: { messages: unread.map((m) => ({ id: m.id, threadId: m.threadId })) } };
      }),
      get: vi.fn(async ({ id }) => {
        const message = state.messages.get(id);
        if (!message) throw notFound(`Message ${id}`);
        return { data: structuredClone(message) };
      }),
      modify: vi.fn(async ({ id, requestBody }) => {
        const message = state.messages.get(id);
        if (!message) throw notFound(`Message ${id}`);
        const remove = new Set(requestBody.removeLabelIds || []);
        message.labelIds = message.labelIds.filter((l) => !remove.has(l));
        return { data: {} };
      }),
    },
    drafts: {
      create: vi.fn(async ({ requestBody }) => {
        const id = `r-${state.nextDraft++}`;
        const draft = { id, message: { id: `dm-${id}`, threadId: requestBody.message.threadId, labelIds: ['DRAFT'] } };
        state.drafts.set(id, draft);
        return { data: structuredClone(draft) };
      }),
      get: vi.fn(async ({ id }) => {
        const draft = state.drafts.get(id);
        if (!draft) throw notFound(`Draft ${id}`);
        return { data: structuredClone(draft) };
      }),
      list: vi.fn(async () => ({
        data: { drafts: [...state.drafts.values()].map((d) => ({ id: d.id, message: { id: d.message.id, threadId: d.message.threadId } })) },
      })),
    },
    threads: {
      get: vi.fn(async ({ id }) => ({ data: { messages: [...state.messages.values()].filter((m) => m.threadId === id) } })),
    },
  };

  return { gmail: { users }, state, deliver };
}

/** A model fake that drafts every actionable email with high confidence. */
export function createFakeAI() {
  return {
    triageEmail: vi.fn(async () => ({ category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'Wants a quote' })),
    draftEmailWithContext: vi.fn(async () => ({
      category: 'LEAD',
      isActionable: true,
      priority: 'HIGH',
      confidenceLevel: 'HIGH',
      requirementsMet: true,
      draftResponse: 'Thanks for reaching out!',
      missingContext: null,
      attachment_uuids: [],
      isTransient: false,
    })),
    evaluateDraft: vi.fn(async () => ({ cleared: true, score: 9, critique: 'Good.', retryable: false })),
  };
}

export const approvedClient = (overrides = {}) => ({
  email: 'owner@example.com',
  status: 'approved',
  workerActive: true,
  refreshToken: 'refresh-token',
  ...overrides,
});
