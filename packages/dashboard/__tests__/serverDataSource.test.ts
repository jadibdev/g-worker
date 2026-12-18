import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const actions = vi.hoisted(() => ({
  getClientData: vi.fn(),
  getMetadata: vi.fn(),
  updateWorkerStatus: vi.fn(),
  updateTone: vi.fn(),
  setMarkAsRead: vi.fn(),
  disconnectClient: vi.fn(),
  saveBusinessContext: vi.fn(),
  submitContextRule: vi.fn(),
  submitPositiveFeedback: vi.fn(),
  submitCorrectionRule: vi.fn(),
  approveAndSendDraft: vi.fn(),
}));
const cabinetActions = vi.hoisted(() => ({
  getCabinetItems: vi.fn(),
  uploadToCabinet: vi.fn(),
  removeFromCabinet: vi.fn(),
}));
vi.mock('../src/app/actions', () => actions);
vi.mock('../src/app/cabinetActions', () => cabinetActions);

import { ServerDataSource } from '../src/data/serverDataSource';
import { StaleAppError } from '../src/data/types';

describe('ServerDataSource', () => {
  let source: ServerDataSource;
  let onChange: Mock<() => void>;

  beforeEach(() => {
    vi.resetAllMocks();
    source = new ServerDataSource();
    onChange = vi.fn();
    source.subscribe(onChange);
  });

  it('maps reads, including signed out and _dbError', async () => {
    actions.getClientData.mockResolvedValueOnce({ hasRefreshToken: true });
    expect(await source.getClient()).toEqual({ ok: true, client: { hasRefreshToken: true } });
    actions.getClientData.mockResolvedValueOnce(null);
    expect(await source.getClient()).toEqual({ ok: true, client: null });
    actions.getClientData.mockResolvedValueOnce({ _dbError: true });
    expect(await source.getClient()).toEqual({ ok: false });
    actions.getMetadata.mockResolvedValueOnce(null);
    expect(await source.getClientMeta()).toBeNull();
    cabinetActions.getCabinetItems.mockResolvedValueOnce(undefined);
    expect(await source.getCabinetItems()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('passes each mutation to its action and notifies once it has settled', async () => {
    const cases: Array<[() => Promise<unknown>, ReturnType<typeof vi.fn>, unknown[]]> = [
      [() => source.setWorkerActive(false), actions.updateWorkerStatus, [false]],
      [() => source.setTone('Casual'), actions.updateTone, ['Casual']],
      [() => source.setMarkAsRead(true), actions.setMarkAsRead, [true]],
      [() => source.saveBusinessContext({ industry: 'HVAC' }), actions.saveBusinessContext, [{ industry: 'HVAC' }]],
      [() => source.submitContext('a1', 'yes', ['f1']), actions.submitContextRule, ['a1', 'yes', ['f1']]],
      [() => source.submitPositiveFeedback('a1'), actions.submitPositiveFeedback, ['a1']],
      [() => source.submitCorrection('a1', 'rule'), actions.submitCorrectionRule, ['a1', 'rule']],
      [() => source.approveAndSendDraft('a1', 'body'), actions.approveAndSendDraft, ['a1', 'body']],
    ];
    for (const [mutate, action, args] of cases) {
      onChange.mockClear();
      action.mockImplementation(async () => expect(onChange).not.toHaveBeenCalled());
      await mutate();
      expect(action).toHaveBeenCalledWith(...args);
      expect(onChange).toHaveBeenCalledOnce();
    }
  });

  it('notifies after a failed mutation and passes its error on', async () => {
    actions.approveAndSendDraft.mockRejectedValueOnce(new Error('Gmail said no'));
    await expect(source.approveAndSendDraft('a1')).rejects.toThrow('Gmail said no');
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('turns redeploy errors into StaleAppError', async () => {
    actions.getMetadata.mockRejectedValueOnce(new Error('fetch failed'));
    await expect(source.getClientMeta()).rejects.toBeInstanceOf(StaleAppError);
    actions.updateWorkerStatus.mockRejectedValueOnce(new Error('UnrecognizedActionError: x'));
    await expect(source.setWorkerActive(true)).rejects.toBeInstanceOf(StaleAppError);
  });

  it('disconnects without a refresh, since the page redirects', async () => {
    await source.disconnect();
    expect(actions.disconnectClient).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('builds the upload form and maps Cabinet results', async () => {
    const file = new File(['x'], 'rates.txt');
    cabinetActions.uploadToCabinet.mockResolvedValueOnce({ success: true, item: { id: 'f1', name: 'rates.txt' } });
    expect(await source.uploadToCabinet({ file, description: 'Rates' })).toEqual({
      success: true,
      item: { id: 'f1', name: 'rates.txt' },
    });
    const form: FormData = cabinetActions.uploadToCabinet.mock.calls[0][0];
    expect((form.get('file') as File).name).toBe('rates.txt');
    expect(form.get('description')).toBe('Rates');
    expect(form.has('type')).toBe(false); // the action then defaults to 'Other'

    cabinetActions.removeFromCabinet.mockResolvedValueOnce({ error: 'Unauthorized' });
    expect(await source.removeFromCabinet('f1')).toEqual({ success: false, error: 'Unauthorized' });
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
