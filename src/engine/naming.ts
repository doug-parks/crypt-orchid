/** Chord naming (R-1.9) and Roman numerals (R-2.7). Pure functions.
 * Names are derived from the actual tone content (semitone + degree), so
 * Key-Mode diatonic sevenths name themselves correctly (Dm7 vs G7 vs Cmaj7).
 */
import { nameOf, scaleSpellings, spellInterval } from './notes';
import type { KeySig, Spelling, Tone } from './types';

export interface NamingContext {
  /** applied extension buttons NOT consumed by a secret combo */
  extCount: number;
  /** a secret-chord quality is active */
  secret: boolean;
  qualityId: string;
  key: KeySig;
  keyMode: boolean;
}

interface Features {
  family: 'maj' | 'min' | 'dim' | 'aug' | 'sus' | 'note';
  susTag: '' | 'sus2' | 'sus4';
  seventh: null | 'dim' | 'min' | 'maj' | 'both';
  sixth: null | 'maj' | 'min';
  ninth: null | 'maj' | 'min';
}

function extractFeatures(tones: Tone[]): Features {
  if (tones.length <= 1) {
    return { family: 'note', susTag: '', seventh: null, sixth: null, ninth: null };
  }
  const byDegree = (d: number): Tone[] => tones.filter((t) => t.degree === d);
  const third = byDegree(3)[0];
  const sus4 = byDegree(4)[0];
  const sus2 = byDegree(2)[0];
  const fifth = byDegree(5)[0];
  const sevenths = byDegree(7);
  const sixth = byDegree(6)[0];
  const ninth = byDegree(9)[0];

  let seventh: Features['seventh'] = null;
  const has = (semi: number) => sevenths.some((t) => t.semi % 12 === semi);
  if (has(10) && has(11)) seventh = 'both';
  else if (has(11)) seventh = 'maj';
  else if (has(10)) seventh = 'min';
  else if (has(9)) seventh = 'dim';

  let family: Features['family'];
  let susTag: Features['susTag'] = '';
  if (!third && sus4) {
    family = 'sus';
    susTag = 'sus4';
  } else if (!third && sus2) {
    family = 'sus';
    susTag = 'sus2';
  } else if (third?.semi === 4 && fifth?.semi === 8) {
    family = 'aug';
  } else if (third?.semi === 3 && fifth?.semi === 6) {
    family = 'dim';
  } else if (third?.semi === 3) {
    family = 'min';
  } else {
    family = 'maj';
  }

  return {
    family,
    susTag,
    seventh,
    sixth: sixth ? (sixth.semi % 12 === 9 ? 'maj' : 'min') : null,
    ninth: ninth ? (ninth.semi % 12 === 2 ? 'maj' : 'min') : null,
  };
}

/** Quality suffix without the root, e.g. "m7", "maj9", "ø7", "6/9sus4".
 * Built as: core digits ("7", "maj9", "6/9") + ♭9 marker + sus tag +
 * parenthetical additions ("(maj7)", "(add6)", "(♭6)", "(add9)"). */
function qualitySuffix(f: Features): string {
  const { family, susTag, seventh, sixth, ninth } = f;
  const maj9 = ninth === 'maj';

  if (family === 'dim') {
    if (seventh === 'dim') return '°7' + (maj9 ? '(add9)' : ninth === 'min' ? '♭9' : '');
    if (seventh === 'min' || seventh === 'both') {
      return (maj9 ? 'ø9' : 'ø7') + (ninth === 'min' ? '♭9' : '') + (seventh === 'both' ? '(maj7)' : '');
    }
    let s = '°';
    if (sixth) s += sixth === 'maj' ? '(add6)' : '(♭6)';
    if (ninth) s += maj9 ? '(add9)' : '(add♭9)';
    return s;
  }

  let core = '';
  let parens = '';
  if (seventh === 'min' || seventh === 'both') {
    core = maj9 ? '9' : '7';
    if (seventh === 'both') parens += '(maj7)';
    if (sixth) parens += sixth === 'maj' ? '(add6)' : '(♭6)';
  } else if (seventh === 'maj') {
    core = maj9 ? 'maj9' : 'maj7';
    if (sixth) parens += sixth === 'maj' ? '(add6)' : '(♭6)';
  } else {
    if (sixth === 'maj') core = maj9 ? '6/9' : '6';
    else if (sixth === 'min') parens += '(♭6)';
    if (maj9 && core !== '6/9') parens += '(add9)';
  }
  if (ninth === 'min') {
    if (seventh) core += '♭9';
    else parens += '(add♭9)';
  }

  switch (family) {
    case 'maj':
      return core + parens;
    case 'min': {
      if (core.startsWith('maj')) return `m(${core})${parens}`;
      if (core === '' && parens === '(add9)') return 'm(add9)';
      return 'm' + core + parens;
    }
    case 'aug':
      return '+' + core + parens;
    case 'sus':
      return core + susTag + parens;
    default:
      return '';
  }
}

const OVERFLOW = ['JAZZ', '???', 'WTF?'];

export interface Named {
  symbol: string;
  roman: string | null;
  spelled: string[];
}

export function nameChord(root: Spelling, tones: Tone[], ctx: NamingContext): Named {
  const sorted = [...tones].sort((a, b) => a.semi - b.semi);
  const spelled = sorted.map((t) => nameOf(spellInterval(root, t)));

  // JAZZ → ??? → WTF? escalation (R-1.9): three or more extensions.
  if (ctx.extCount >= 3) {
    const level = Math.min(OVERFLOW.length - 1, ctx.extCount - 3 + (ctx.secret ? 1 : 0));
    return { symbol: OVERFLOW[level], roman: null, spelled };
  }

  const features = extractFeatures(sorted);
  if (features.family === 'note') {
    return { symbol: nameOf(root), roman: null, spelled };
  }
  const suffix = qualitySuffix(features);
  const symbol = nameOf(root) + suffix;
  const roman = ctx.keyMode ? romanNumeral(root, features, suffix, ctx.key) : null;
  return { symbol, roman, spelled };
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

function romanNumeral(root: Spelling, f: Features, suffix: string, key: KeySig): string {
  const scale = scaleSpellings(key);
  const idx = scale.findIndex((s) => s.letter === root.letter);
  if (idx === -1) return '';
  const alterDiff = root.alter - scale[idx].alter;
  const prefix =
    alterDiff > 0 ? '♯'.repeat(alterDiff) : alterDiff < 0 ? '♭'.repeat(-alterDiff) : '';
  const lower = f.family === 'min' || f.family === 'dim';
  const numeral = lower ? NUMERALS[idx].toLowerCase() : NUMERALS[idx];
  // Reuse the symbol suffix, minus the minor family's leading "m".
  let romanSuffix = suffix;
  if (f.family === 'min') romanSuffix = romanSuffix.replace(/^m(?!aj)/, '');
  return prefix + numeral + romanSuffix;
}
