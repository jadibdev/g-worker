import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GeminiClient } from './geminiClient.js';
import { GoogleGenAI } from '@google/genai';

vi.mock('@google/genai');

describe('GeminiClient Contract Tests', () => {
    let client;
    let generateContentMock;

    beforeEach(() => {
        vi.clearAllMocks();
        process.env.GOOGLE_CLOUD_PROJECT = 'test-project';
        client = new GeminiClient();
        generateContentMock = vi.fn();
        client.ai = {
            models: { generateContent: generateContentMock }
        };
        // Mock console to avoid spam
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    it('1. Normal structured response (Success)', async () => {
        generateContentMock.mockResolvedValue({
            candidates: [
                { content: { parts: [{ text: '{"category":"INQUIRY", "isActionable":true, "priority":"HIGH", "senderIntent":"test"}' }] } }
            ],
            text: '{"category":"INQUIRY", "isActionable":true, "priority":"HIGH", "senderIntent":"test"}'
        });

        const res = await client.triageEmail("test prompt");
        expect(res.category).toBe("INQUIRY");
        expect(res.isActionable).toBe(true);
        expect(generateContentMock).toHaveBeenCalledTimes(1);
    });

    it('2. Empty candidates (Safety Block)', async () => {
        generateContentMock.mockResolvedValue({
            candidates: []
        });

        const res = await client.triageEmail("test prompt");
        // Safe failure result for triage
        expect(res.category).toBe("UNKNOWN");
        expect(res.isActionable).toBe(false);
        // Safety block should NOT retry
        expect(generateContentMock).toHaveBeenCalledTimes(1);
    });

    it('3. Malformed JSON (Schema Failure)', async () => {
        generateContentMock.mockResolvedValue({
            candidates: [
                { content: { parts: [{ text: 'NOT JSON' }] } }
            ],
            text: 'NOT JSON'
        });

        const res = await client.triageEmail("test prompt");
        // Safe failure result for triage
        expect(res.category).toBe("UNKNOWN");
        // Schema failure should NOT retry
        expect(generateContentMock).toHaveBeenCalledTimes(1);
    });

    it('4. Schema Missing Required Key', async () => {
        generateContentMock.mockResolvedValue({
            candidates: [
                { content: { parts: [{ text: '{"category":"INQUIRY"}' }] } } // Missing isActionable, etc.
            ],
            text: '{"category":"INQUIRY"}'
        });

        const res = await client.triageEmail("test prompt");
        // Safe failure result
        expect(res.category).toBe("UNKNOWN");
        // Schema failure should NOT retry
        expect(generateContentMock).toHaveBeenCalledTimes(1);
    });

    it('5. Transient API failure (503) -> Success on Retry', async () => {
        generateContentMock
            .mockRejectedValueOnce({ status: 503, message: 'Service Unavailable' })
            .mockResolvedValueOnce({
                candidates: [
                    { content: { parts: [{ text: '{"category":"SUPPORT", "isActionable":true, "priority":"LOW", "senderIntent":"test"}' }] } }
                ],
                text: '{"category":"SUPPORT", "isActionable":true, "priority":"LOW", "senderIntent":"test"}'
            });

        const res = await client.triageEmail("test prompt");
        expect(res.category).toBe("SUPPORT");
        expect(generateContentMock).toHaveBeenCalledTimes(2);
        // First call target model, second call fallback model
        expect(generateContentMock.mock.calls[0][0].model).toBe('gemini-3.6-flash');
        expect(generateContentMock.mock.calls[1][0].model).toBe('gemini-2.5-flash');
    });

    it('6. Transient API failure (429) -> Failure on Retry (Bounded)', async () => {
        generateContentMock
            .mockRejectedValueOnce({ status: 429, message: 'Quota limit' })
            .mockRejectedValueOnce({ status: 429, message: 'Quota limit' });

        const res = await client.triageEmail("test prompt");
        expect(res.category).toBe("UNKNOWN");
        // Bounded to exactly 1 retry (total 2 attempts)
        expect(generateContentMock).toHaveBeenCalledTimes(2);
    });

    describe('Structured Outputs Enforcement', () => {
        it('draftEmailWithContext passes draftSchema in config.responseSchema with responseMimeType application/json', async () => {
            const validDraftResponse = {
                category: "LEAD",
                isActionable: true,
                priority: "HIGH",
                draftResponse: "Hi John,\n\nThanks for reaching out.\n\nBest regards,\nAlice",
                confidenceLevel: "HIGH",
                missingContext: "",
                requirements: [],
                requirementsMet: true,
                attachment_uuids: ["uuid-doc-123"],
                isTransient: false
            };

            generateContentMock.mockResolvedValue({
                candidates: [
                    { content: { parts: [{ text: JSON.stringify(validDraftResponse) }] } }
                ],
                text: JSON.stringify(validDraftResponse)
            });

            const res = await client.draftEmailWithContext("test draft prompt");
            expect(res).toEqual(validDraftResponse);

            expect(generateContentMock).toHaveBeenCalledTimes(1);
            const callConfig = generateContentMock.mock.calls[0][0];
            expect(callConfig.model).toBe('gemini-3.1-pro-preview');
            expect(callConfig.config.responseMimeType).toBe("application/json");
            expect(callConfig.config.responseSchema).toBeDefined();
            expect(callConfig.config.responseSchema.properties).toHaveProperty('attachment_uuids');
            expect(callConfig.config.responseSchema.required).toContain('category');
            expect(callConfig.config.responseSchema.required).toContain('confidenceLevel');
            expect(callConfig.config.responseSchema.required).toContain('requirementsMet');
        });

        it('draftEmailWithContext does not retry on schema validation failure and returns safe failure result', async () => {
            const invalidDraftMissingRequired = {
                category: "LEAD"
                // Missing isActionable, priority, confidenceLevel, requirementsMet, isTransient, missingContext
            };

            generateContentMock.mockResolvedValue({
                candidates: [
                    { content: { parts: [{ text: JSON.stringify(invalidDraftMissingRequired) }] } }
                ],
                text: JSON.stringify(invalidDraftMissingRequired)
            });

            const res = await client.draftEmailWithContext("test draft prompt");
            expect(res.category).toBe("UNKNOWN");
            expect(res.confidenceLevel).toBe("LOW");
            expect(res.requirementsMet).toBe(false);
            expect(generateContentMock).toHaveBeenCalledTimes(1); // No retries on schema failure
        });
    });
});
