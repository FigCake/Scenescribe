import { t } from './i18n';

export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'vertex' | 'compatible';

export interface EngineSettings {
  provider: ProviderId | null;
  models: Partial<Record<ProviderId, string>>;
  baseUrl: string;
  effort: 'low' | 'medium' | 'high';
  agreed: ProviderId[];
  location: string;
  asrAgreed: string[];
  customModels: Partial<Record<ProviderId, string[]>>;
  serverModels: Partial<Record<ProviderId, string[]>>;
}

export const DEFAULT_ENGINE: EngineSettings = { provider: null, models: {}, baseUrl: '', effort: 'medium', agreed: [], location: 'global', asrAgreed: [], customModels: {}, serverModels: {} };

export const VERTEX_LOCATIONS = ['global', 'us', 'eu', 'us-east5', 'us-central1', 'europe-west1', 'europe-west4', 'asia-northeast1', 'asia-northeast3', 'asia-southeast1'];

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  company: string;
  keyUrl: string;
  suggested: ModelOption[];
  defaultModel: string;
  needsKey: boolean;
  policy: string[];
  policyUrl: string;
  warning?: string;
}

export const CHECKED_AT = '2026-11-15';

export interface ModelOption {
  id: string;
  label: string;
}

const CLAUDE_2026: ModelOption[] = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (recommended)' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (cheaper, faster)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest)' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable, expensive)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
  { id: 'claude-fable-5', label: 'Claude Fable 5' },
  { id: 'claude-opus-5', label: 'Claude Opus 5' },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
  { id: 'claude-opus-4-7', label: 'Claude Opus 4.7' },
  { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
];

const GEMINI_2026: ModelOption[] = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
];

const OPENAI_2026: ModelOption[] = [
  { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna (cheaper)' },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
  { id: 'gpt-5.6', label: 'GPT-5.6' },
  { id: 'gpt-5.5', label: 'GPT-5.5' },
  { id: 'gpt-5.5-pro', label: 'GPT-5.5 Pro' },
  { id: 'gpt-5.4', label: 'GPT-5.4' },
  { id: 'gpt-5.4-pro', label: 'GPT-5.4 Pro' },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
  { id: 'gpt-5.4-nano', label: 'GPT-5.4 nano' },
];

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'anthropic',
    name: 'Claude',
    company: 'Anthropic',
    keyUrl: 'https://platform.claude.com/settings/keys',
    suggested: CLAUDE_2026,
    defaultModel: 'claude-opus-5-6',
    needsKey: true,
    policy: [
      'API inputs and outputs are not used for training by default (commercial terms).',
      'Deleted within 30 days, unless retained longer for policy enforcement or legal reasons.',
    ],
    policyUrl: 'https://privacy.claude.com/en/articles/7996866',
  },
  {
    id: 'openai',
    name: 'OpenAI (GPT)',
    company: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    suggested: OPENAI_2026,
    defaultModel: '',
    needsKey: true,
    policy: [
      'API data is not used for training unless you opt in.',
      'Logs are kept up to 30 days for abuse monitoring.',
    ],
    policyUrl: 'https://developers.openai.com/api/docs/guides/your-data',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    company: 'Google',
    keyUrl: 'https://aistudio.google.com/apikey',
    suggested: GEMINI_2026,
    defaultModel: '',
    needsKey: true,
    policy: [
      'Paid (billing-enabled) keys: data is not used to improve products; logged for a limited time for abuse detection.',
      'Free keys: inputs and outputs may be used to improve Google products and may be reviewed by humans.',
    ],
    policyUrl: 'https://ai.google.dev/gemini-api/terms',
    warning: 'With a free key, subtitle text may be used to improve Google products. Use a paid key for confidential work.',
  },
  {
    id: 'vertex',
    name: 'Vertex AI',
    company: 'Google Cloud',
    keyUrl: 'https://console.cloud.google.com/iam-admin/serviceaccounts',
    suggested: [...CLAUDE_2026, ...GEMINI_2026],
    defaultModel: 'claude-opus-5-6',
    needsKey: true,
    policy: [
      'Under Google Cloud terms, data is not used for training without permission. The same applies to Claude models.',
      'Gemini briefly caches data in memory for speed. You can disable this in project settings.',
      'Requests may be logged for abuse monitoring (except invoiced accounts). Exceptions can be requested.',
    ],
    policyUrl: 'https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance',
  },
  {
    id: 'compatible',
    name: 'OpenAI-compatible',
    company: 'Custom server',
    keyUrl: '',
    suggested: [],
    defaultModel: '',
    needsKey: false,
    policy: [
      'With a local server (e.g. Ollama, LM Studio), subtitles never leave this computer.',
      'With a third-party server, that provider\'s policy applies.',
    ],
    policyUrl: '',
  },
];

export const COMPATIBLE_EXAMPLES = [
  { name: 'Ollama', url: 'http://localhost:11434/v1' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1' },
  { name: 'llama.cpp', url: 'http://localhost:8080/v1' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { name: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
];

export function providerInfo(id: ProviderId | null | undefined): ProviderInfo | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export const SENT_ITEMS = [
  'Source subtitles, plus surrounding lines for context (with existing translations)',
  'The four Reference Info prompts, glossary, and character names',
  'Video and audio files are never sent',
];

export function currentModel(e: EngineSettings): string {
  if (!e.provider) return '';
  return e.models[e.provider] ?? providerInfo(e.provider)?.defaultModel ?? '';
}

export function modelGroups(e: EngineSettings, p: ProviderInfo): { suggested: ModelOption[]; mine: string[]; server: string[] } {
  const suggested = p.suggested;
  const known = new Set(suggested.map((m) => m.id));
  const mine = (e.customModels[p.id] ?? []).filter((m) => !known.has(m));
  mine.forEach((m) => known.add(m));
  const server = (e.serverModels[p.id] ?? []).filter((m) => !known.has(m));
  return { suggested, mine, server };
}

export function engineLabel(e: EngineSettings): string {
  const p = providerInfo(e.provider);
  if (!p) return t('Not Set');
  const m = currentModel(e);
  const s = p.suggested.find((x) => x.id === m)?.label.replace(/ \(.*\)$/, '');
  return m ? s ?? m : `${p.name} (${t('No Model')})`;
}

export const BATCH_SIZES = [20, 40, 60, 80, 100];

export function recommendBatchSize(model: string | null | undefined): number {
  const m = (model ?? '').toLowerCase();
  if (!m) return 40;
  if (/haiku|flash|luna|\bmini\b|\bnano\b|lite|small|tiny|gemma|\b[1-9]b\b|[^0-9][1-9]b$/.test(m)) return 40;
  if (/opus|fable|\bpro\b|-pro|gpt-5(?!.*mini)/.test(m)) return 80;
  return 60;
}
