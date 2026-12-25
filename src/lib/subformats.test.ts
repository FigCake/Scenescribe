import { describe, expect, it } from 'vitest';
import { assText, parseAss, parseSubtitles, parseVtt, vttText } from './subformats';

const ASS = `[Script Info]
Title: test

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,note
Dialogue: 0,0:00:05.50,0:00:07.00,Default,Paolo,0,0,0,,{\\i1}Ciao,{\\i0} Giulia!\\NDove vai?
Dialogue: 0,0:00:01.00,0:00:02.25,Default,,0,0,0,,Prima\\hriga
Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,{\\pos(10,10)}
`;

const VTT = `WEBVTT

NOTE a comment

STYLE
::cue { color: yellow }

intro
00:01.000 --> 00:02.500 align:start position:10%
<v Paolo>Ciao &amp; <i>arrivederci</i>

1:00:03.000 --> 1:00:04.000
Seconda
riga
`;

describe('Reading subtitle files', () => {
  it('.ass: Dialogue only, text with commas, tags removed, \\N line breaks, empty lines skipped', () => {
    const c = parseAss(ASS);
    expect(c.map((x) => [x.start, x.end, x.text])).toEqual([
      [5500, 7000, 'Ciao, Giulia!\nDove vai?'],
      [1000, 2250, 'Prima riga'],
    ]);
    expect(assText('{\\b1}A{\\b0}\\nB')).toBe('A\nB');
  });

  it('.vtt: skips header, NOTE and STYLE; times without hours; strips tags and decodes &amp;; multiple lines', () => {
    const c = parseVtt(VTT);
    expect(c.map((x) => [x.start, x.end, x.text])).toEqual([
      [1000, 2500, 'Ciao & arrivederci'],
      [3603000, 3604000, 'Seconda\nriga'],
    ]);
    expect(vttText('<c.yellow>Hi</c> &lt;3')).toBe('Hi <3');
  });

  it('Picks by extension and sorts by time', () => {
    expect(parseSubtitles(ASS, 'ASS').map((x) => x.start)).toEqual([1000, 5500]);
    expect(parseSubtitles('2\n00:00:05,000 --> 00:00:06,000\nB\n\n1\n00:00:01,000 --> 00:00:02,000\nA\n', 'srt').map((x) => x.text)).toEqual(['A', 'B']);
  });
  it('.vtt: a line with only spaces also separates cues', () => {
    const v = 'WEBVTT\n\n00:01.000 --> 00:02.000\nA\n  \n00:03.000 --> 00:04.000\nB\n';
    expect(parseVtt(v).map((x) => x.text)).toEqual(['A', 'B']);
  });
});

describe('ASS drawings', () => {
  it('leaves out shapes but keeps text and positions', () => {
    expect(assText('{\\an7\\p1}m 0 0 l 100 0 100 50{\\p0}')).toBe('');
    expect(assText('{\\p1}m 0 0 l 5 5{\\p0}Hello')).toBe('Hello');
    expect(assText('{\\pos(10,10)}Hello')).toBe('Hello');
  });
});
