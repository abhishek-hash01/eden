// Procedural sprites for people and huts. Appearance comes from genes; clothing colour from the settlement they belong to.
export const SPR_W = 5;
export const SPR_H = 7;
export const HUT = 9;

const SKIN = ['#f1cfa6', '#dba878', '#b47d4e', '#7b4f2e'];
const HAIR = ['#1d1a18', '#5a3a20', '#a2562a', '#d9b25a'];
const GREY = '#cfcfd6';
const LEGS = '#4a3b2a';

/** Index 0 is "no settlement" (undyed cloth); 1..12 are settlement colours. */
export const TRIBE: string[] = ['#cdbf9c'];
for (let k = 0; k < 12; k++) TRIBE.push(`hsl(${(k * 150 + 8) % 360} ${k % 2 ? 58 : 70}% ${k % 3 === 0 ? 46 : 56}%)`);
export const tribeIndex = (settlement: number) => (settlement < 0 ? 0 : 1 + (settlement % 12));

const ADULT = ['.HHH.', '.SSS.', '.CCC.', 'SCCCS', '.CCC.', '.L.L.', '.L.L.'];
const ADULT_F = ['.HHH.', 'HSSSH', 'HCCCH', 'SCCCS', '.CCC.', '.CCC.', '.L.L.'];
const CHILD = ['.....', '.....', '.HHH.', '.SSS.', '.CCC.', '.CCC.', '.L.L.'];
const STEP = ['.L.L.', 'L..L.'];

export interface Sprites {
  people: HTMLCanvasElement;
  huts: HTMLCanvasElement;
  /** Source x,y in the people atlas. */
  personAt(tribe: number, sex: number, stage: number, skin: number, hair: number, frame: number): [number, number];
}

const COLS = 96;

export function buildSprites(): Sprites {
  const people = document.createElement('canvas');
  const total = 13 * 2 * 3 * 4 * 4 * 2;
  people.width = COLS * SPR_W;
  people.height = Math.ceil(total / COLS) * SPR_H;
  const g = people.getContext('2d')!;
  const index = (tribe: number, sex: number, stage: number, skin: number, hair: number, frame: number) =>
    ((((tribe * 2 + sex) * 3 + stage) * 4 + skin) * 4 + hair) * 2 + frame;
  for (let tribe = 0; tribe < 13; tribe++) for (let sex = 0; sex < 2; sex++) for (let stage = 0; stage < 3; stage++)
    for (let skin = 0; skin < 4; skin++) for (let hair = 0; hair < 4; hair++) for (let frame = 0; frame < 2; frame++) {
      const i = index(tribe, sex, stage, skin, hair, frame);
      const ox = (i % COLS) * SPR_W, oy = Math.floor(i / COLS) * SPR_H;
      const shape = (stage === 0 ? CHILD : sex === 0 ? ADULT_F : ADULT).slice();
      if (frame === 1) { shape[6] = STEP[1]; if (stage !== 0 && sex === 1) shape[5] = STEP[0]; }
      const pal: Record<string, string> = { H: stage === 2 ? GREY : HAIR[hair], S: SKIN[skin], C: TRIBE[tribe], L: LEGS };
      for (let r = 0; r < SPR_H; r++) for (let c = 0; c < SPR_W; c++) {
        const ch = shape[r][c];
        if (ch === '.') continue;
        g.fillStyle = pal[ch];
        g.fillRect(ox + c, oy + r, 1, 1);
      }
    }

  const HUT_SHAPE = ['...RRR...', '..RRrRR..', '.RRRRRrR.', 'RRrRRRRRR', 'ttttttttt', '.WWWDWWW.', '.WwWDWWw.', '.WWWDWWW.', '.sssssss.'];
  const huts = document.createElement('canvas');
  huts.width = HUT * 13;
  huts.height = HUT;
  const hg = huts.getContext('2d')!;
  for (let tribe = 0; tribe < 13; tribe++) {
    const pal: Record<string, string> = { R: '#cdab5c', r: '#a98b45', t: tribe === 0 ? '#8f7647' : TRIBE[tribe], W: '#8a6a45', w: '#775a3a', D: '#33241a', s: 'rgba(30,40,25,0.35)' };
    for (let r = 0; r < HUT; r++) for (let c = 0; c < HUT; c++) {
      const ch = HUT_SHAPE[r][c];
      if (ch === '.') continue;
      hg.fillStyle = pal[ch];
      hg.fillRect(tribe * HUT + c, r, 1, 1);
    }
  }

  return {
    people, huts,
    personAt(tribe, sex, stage, skin, hair, frame) {
      const i = index(tribe, sex, stage, skin, hair, frame);
      return [(i % COLS) * SPR_W, Math.floor(i / COLS) * SPR_H];
    },
  };
}
