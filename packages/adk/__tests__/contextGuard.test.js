import { vi, describe, it, expect, beforeEach } from 'vitest';

// A scanned PDF: pdf-parse finds no text layer, so parseAttachment must fall back to OCR.
const { mockPdfParse } = vi.hoisted(() => ({ mockPdfParse: vi.fn() }));
vi.mock('pdf-parse/lib/pdf-parse.js', () => ({ default: mockPdfParse }));

import { ContextGuard } from '../src/context/contextGuard.js';

describe('ContextGuard', () => {
  let ai;
  let store;
  let cabinet;

  beforeEach(() => {
    mockPdfParse.mockReset().mockResolvedValue({ text: '' });

    ai = {
      ocrDocument: vi.fn().mockResolvedValue('HOURLY RATE: $150/hr'),
      draftEmailWithContext: vi.fn().mockResolvedValue({
        requirementsMet: true,
        isTransient: false,
        requirements: [],
        draftResponse: 'Our rate is $150/hr.'
      })
    };
    store = {
      getFilesFromRegistry: vi.fn().mockResolvedValue([
        { id: 'file_1', name: 'RATES.pdf', storageName: '123_rates.pdf' }
      ])
    };
    cabinet = {
      downloadFile: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4 scanned image only'))
    };
  });

  it('OCRs a scanned PDF attached to an Amber-card answer with its own AI client', async () => {
    const guard = new ContextGuard(ai, store, cabinet);
    const client = { id: 'user_1', cabinet: ['file_1'] };
    const activity = { sender: 'a@b.com', subject: 'Rates?', requirements: ['Rates'] };

    const result = await guard.processResponse(client, activity, 'See the attached rates', ['file_1']);

    expect(cabinet.downloadFile).toHaveBeenCalledWith('user_1', '123_rates.pdf');
    expect(ai.ocrDocument).toHaveBeenCalledTimes(1);
    expect(ai.ocrDocument).toHaveBeenCalledWith(
      Buffer.from('%PDF-1.4 scanned image only').toString('base64'),
      'application/pdf'
    );
    // The OCR text reaches the validation prompt.
    expect(ai.draftEmailWithContext.mock.calls[0][0]).toContain('HOURLY RATE: $150/hr');
    expect(result.isComplete).toBe(true);
  });
});
