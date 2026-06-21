import type { CloudflareGatewayConfig, TranslationProvider } from './types';

const SYSTEM_RULES = `Bạn là dịch giả chuyên dịch tài liệu kỹ thuật từ tiếng Anh sang tiếng Việt.

QUY TẮC:
1. Dịch tự nhiên, đúng ngữ pháp tiếng Việt, không dịch máy móc.
2. Giữ NGUYÊN các đoạn được bao bởi [[…]] — không dịch, không sửa.
3. Giữ NGUYÊN các ký hiệu markdown: **bold**, *italic*, ~~strikethrough~~, ## heading.
4. Thuật ngữ kỹ thuật phổ biến (API, framework, database, deploy, repository, commit, branch...) GIỮ tiếng Anh, không dịch ép.
5. Tên hàm/biến/file/lệnh CLI: giữ nguyên.
6. CHỈ trả về bản dịch, KHÔNG giải thích, KHÔNG bao bởi \`\`\`.`;

function buildPrompt(text: string, targetLang: string): string {
  const langLabel = targetLang === 'vi' ? 'tiếng Việt' : targetLang;
  return `${SYSTEM_RULES}\n\nDịch đoạn sau sang ${langLabel}:\n\n${text}`;
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  error?: { message?: string };
}

export class CloudflareGatewayProvider implements TranslationProvider {
  readonly id = 'cloudflare-gateway';
  readonly modelId: string;
  private readonly gatewayUrl: string;
  private readonly apiKey: string;
  private readonly aigToken: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(config: CloudflareGatewayConfig) {
    this.gatewayUrl = config.gatewayUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.aigToken = config.aigToken;
    this.modelId = config.model;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async translate(text: string, targetLang: string): Promise<string> {
    const url = `${this.gatewayUrl}/v1beta/models/${this.modelId}:generateContent`;
    const body = {
      contents: [{ parts: [{ text: buildPrompt(text, targetLang) }] }]
    };

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-goog-api-key': this.apiKey
    };
    if (this.aigToken) {
      headers['cf-aig-authorization'] = `Bearer ${this.aigToken}`;
    }

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const raw = await res.text().catch(() => '');
      throw new Error(`Cloudflare gateway HTTP ${res.status}: ${raw || res.statusText}`);
    }

    const data = (await res.json()) as GeminiResponse;
    const translated = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof translated !== 'string' || translated.length === 0) {
      throw new Error(`Cloudflare gateway returned invalid response shape: ${JSON.stringify(data).slice(0, 200)}`);
    }
    return translated;
  }
}
