const W = '#f4f4f2';

const COLORS: Record<string, [string, string, string]> = {
  it: ['#009246', W, '#ce2b37'],
  fr: ['#0055a4', W, '#ef4135'],
  en: ['#012169', W, '#c8102e'],
  de: ['#000000', '#dd0000', '#ffce00'],
  es: ['#aa151b', '#f1bf00', '#aa151b'],
  pt: ['#006600', '#ffcc00', '#ff0000'],
  nl: ['#ae1c28', W, '#21468b'],
  ru: [W, '#0039a6', '#d52b1e'],
  uk: ['#0057b7', '#ffd700', '#0057b7'],
  pl: [W, '#dc143c', W],
  ro: ['#002b7f', '#fcd116', '#ce1126'],
  hu: ['#ce2939', W, '#477050'],
  cs: [W, '#11457e', '#d7141a'],
  sv: ['#006aa7', '#fecc00', '#006aa7'],
  da: ['#c8102e', W, '#c8102e'],
  no: ['#ba0c2f', W, '#00205b'],
  fi: [W, '#002f6c', W],
  el: ['#0d5eaf', W, '#0d5eaf'],
  tr: ['#e30a17', W, '#e30a17'],
  ar: ['#007a3d', W, '#000000'],
  he: [W, '#0038b8', W],
  hi: ['#ff9933', W, '#138808'],
  ja: [W, '#bc002d', W],
  ko: ['#cd2e3a', W, '#0047a0'],
  zh: ['#de2910', '#ffde00', '#de2910'],
  th: ['#a51931', '#2d2a4a', '#a51931'],
  vi: ['#da251d', '#ffff00', '#da251d'],
  id: ['#ff0000', W, '#ff0000'],
  ga: ['#169b62', W, '#ff883e'],
};

export function languageColors(code: string | null | undefined): [string, string, string] | null {
  if (!code || code === 'auto') return null;
  return COLORS[code.toLowerCase().split(/[-_]/)[0]] ?? null;
}
