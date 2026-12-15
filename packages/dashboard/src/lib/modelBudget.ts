import { services } from '@/lib/services';

/**
 * Whether a user-started model action may run. Self-hosted (allowance off):
 * always. Hosted: one unit of the account's `redraftLimit`, taken atomically
 * before any model call.
 */
export async function takeModelAction(userId: string): Promise<boolean> {
  if (!services.config?.allowance?.enforce) return true;
  return services.store.chargeRedraft(userId);
}

/**
 * The AI client to hand to `parseAttachment` for a user-started action.
 * Hosted: each OCR call (a scanned PDF) first takes one redraft unit and
 * returns '' when none is left; text PDFs never call OCR, so they stay free.
 * Self-hosted: the client as it is.
 */
export function withOcrBudget<T extends { ocrDocument(base64Data: string, mimeType: string): Promise<string> }>(
  ai: T,
  userId: string,
): Pick<T, 'ocrDocument'> {
  if (!services.config?.allowance?.enforce) return ai;
  return {
    ocrDocument: async (base64Data, mimeType) =>
      (await takeModelAction(userId)) ? ai.ocrDocument(base64Data, mimeType) : '',
  } as Pick<T, 'ocrDocument'>;
}
