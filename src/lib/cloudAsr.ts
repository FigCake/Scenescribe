export type CloudService = 'openai' | 'groq';

export interface CloudModel {
  id: string;
  service: CloudService;
  model: string;
  label: string;
  perHour: number;
}

export const CLOUD_MODELS: CloudModel[] = [
  { id: 'cloud:groq:whisper-large-v3-turbo', service: 'groq', model: 'whisper-large-v3-turbo', label: 'Groq · Whisper large-v3-turbo (fast, cheap)', perHour: 0.04 },
  { id: 'cloud:groq:whisper-large-v3', service: 'groq', model: 'whisper-large-v3', label: 'Groq · Whisper large-v3 (more accurate)', perHour: 0.111 },
  { id: 'cloud:openai:whisper-1', service: 'openai', model: 'whisper-1', label: 'OpenAI · whisper-1', perHour: 0.36 },
];

export interface CloudServiceInfo {
  id: CloudService;
  name: string;
  keyUrl: string;
  policy: string[];
  policyUrl: string;
  sharedKey: boolean;
}

export const CLOUD_CHECKED_AT = '2026-11-16';

export const CLOUD_SERVICES: CloudServiceInfo[] = [
  {
    id: 'groq',
    name: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
    policy: [
      'Requests are not retained by default, but may be kept up to 30 days for troubleshooting or abuse investigation.',
      'Zero data retention (ZDR) can be enabled under Data Controls in the Groq console.',
      'Training use is governed by the Groq terms (Data Processing Addendum).',
    ],
    policyUrl: 'https://console.groq.com/docs/your-data',
    sharedKey: false,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    policy: ['API data is not used for training unless you opt in.', 'Logs are kept up to 30 days for abuse monitoring.'],
    policyUrl: 'https://developers.openai.com/api/docs/guides/your-data',
    sharedKey: true,
  },
];

export const CLOUD_SENT_ITEMS = [
  'Speech segments only (16 kHz mono; music and silence removed)',
  'Names from Recognition Hints, and the language if set',
  'Video and subtitle files are never sent',
];

export function isCloudModel(id: string | null | undefined): boolean {
  return !!id && id.startsWith('cloud:');
}

export function cloudModel(id: string | null | undefined): CloudModel | undefined {
  return CLOUD_MODELS.find((m) => m.id === id);
}

export function cloudService(id: CloudService): CloudServiceInfo {
  return CLOUD_SERVICES.find((s) => s.id === id)!;
}

export function cloudCost(model: CloudModel, sentMs: number, requests = 1): number {
  const ms = model.service === 'groq' ? Math.max(sentMs, requests * 10_000) : sentMs;
  return (ms / 3_600_000) * model.perHour;
}
