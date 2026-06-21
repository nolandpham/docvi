import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse, type DefaultBodyType, type StrictRequest } from 'msw';
import { CloudflareGatewayProvider } from '@main/services/providers/cloudflare-gateway';

const GATEWAY = 'https://gateway.ai.cloudflare.com/v1/acc/gw/google-ai-studio';
const MODEL = 'gemini-2.5-flash';
const API_KEY = 'AIza_FAKE_KEY';

interface CapturedRequest {
  headers: Headers;
  url: string;
  body: { contents: Array<{ parts: Array<{ text: string }> }> };
}

let captured: CapturedRequest | null = null;

const server = setupServer(
  http.post(
    `${GATEWAY}/v1beta/models/${MODEL}:generateContent`,
    async ({ request }: { request: StrictRequest<DefaultBodyType> }) => {
      captured = {
        headers: request.headers,
        url: request.url,
        body: (await request.json()) as CapturedRequest['body']
      };
      return HttpResponse.json({
        candidates: [
          {
            content: { parts: [{ text: 'Xin chào thế giới' }], role: 'model' },
            finishReason: 'STOP'
          }
        ]
      });
    }
  )
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  captured = null;
});
afterAll(() => server.close());

function makeProvider(): CloudflareGatewayProvider {
  return new CloudflareGatewayProvider({ gatewayUrl: GATEWAY, apiKey: API_KEY, model: MODEL });
}

describe('CloudflareGatewayProvider', () => {
  it('returns translated text on 200 OK', async () => {
    server.use(
      http.post(`${GATEWAY}/v1beta/models/${MODEL}:generateContent`, () => {
        return HttpResponse.json({
          candidates: [{ content: { parts: [{ text: 'Xin chào thế giới' }] } }]
        });
      })
    );
    const provider = makeProvider();
    const out = await provider.translate('Hello world', 'vi');
    expect(out).toBe('Xin chào thế giới');
  });

  it('sends x-goog-api-key header and includes source text in body', async () => {
    const provider = makeProvider();
    await provider.translate('The quick brown fox.', 'vi');
    expect(captured?.headers.get('x-goog-api-key')).toBe(API_KEY);
    expect(captured?.headers.get('content-type')).toContain('application/json');
    const promptText = captured?.body.contents[0]?.parts[0]?.text;
    expect(promptText).toContain('The quick brown fox.');
    expect(promptText).toMatch(/Việt/i);
  });

  it('throws AUTH-shaped error on 401', async () => {
    server.use(
      http.post(`${GATEWAY}/v1beta/models/${MODEL}:generateContent`, () => {
        return HttpResponse.json(
          { error: { message: 'API key invalid' } },
          { status: 401 }
        );
      })
    );
    const provider = makeProvider();
    await expect(provider.translate('Hi', 'vi')).rejects.toThrow(/401|API key/i);
  });

  it('throws on 500', async () => {
    server.use(
      http.post(`${GATEWAY}/v1beta/models/${MODEL}:generateContent`, () => {
        return new HttpResponse('upstream boom', { status: 500 });
      })
    );
    const provider = makeProvider();
    await expect(provider.translate('Hi', 'vi')).rejects.toThrow(/500|boom/i);
  });

  it('throws when response shape is invalid', async () => {
    server.use(
      http.post(`${GATEWAY}/v1beta/models/${MODEL}:generateContent`, () => {
        return HttpResponse.json({ no_candidates_here: true });
      })
    );
    const provider = makeProvider();
    await expect(provider.translate('Hi', 'vi')).rejects.toThrow();
  });
});
