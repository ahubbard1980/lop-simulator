// Which wording each Nexus Lord's abilities (lordAbilities.ts) were written
// from: a fingerprint of both sides' rules text. When a Lord's text is changed
// in the Card Editor the fingerprints stop matching, and the game leaves that
// Lord to be played by hand rather than do what its card used to say. To bring
// it back, bring its entry in lordAbilities.ts up to date, then run
//   node scripts/check-lords.mjs --update

/** Letters and digits only, so a comma or a space doesn't count as a change. */
export function textKey(front: string | undefined, back: string | undefined): string {
  const text = [front, back].map((t) => (t ?? '').toLowerCase().replace(/[^a-z0-9+\-/:]/g, '')).join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export const LORD_TEXT: Record<string, string> = {
  Aelorian: '8xy3hq',
  Lorian: '8wgtw',
  Seralyth: '1i8l3ce',
  Drazhul: '1vvnwju',
  Vekk: '1qucoeh',
  Xalith: 'mm8eqi',
  Khaz: '1wkqblh',
  Mirexa: '1oq4tdn',
  Valthorian: 'rwmd1f',
  Curasais: '1y5affo',
  Maerion: '18hgdzh',
  Seris: '168h91i',
  Elowen: '1biq6dg',
  Fraela: '1a05ubd',
  Ragnar: '1uxki46',
};
