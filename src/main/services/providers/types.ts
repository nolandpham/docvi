export interface TranslationProvider {
  readonly id: string;
  readonly modelId: string;
  translate(text: string, targetLang: string): Promise<string>;
}

export interface CloudflareGatewayConfig {
  gatewayUrl: string;
  apiKey: string;
  model: string;
  aigToken?: string;
  fetchImpl?: typeof fetch;
}
