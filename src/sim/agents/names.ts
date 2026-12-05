import { RngState, rpick, rnd } from '../core/rng';

const START = ['Ka', 'Mi', 'To', 'Ae', 'El', 'Or', 'Na', 'Su', 'Be', 'Da', 'Il', 'Ru', 'Ya', 'Ze', 'Ha', 'Lo', 'Ti', 'Am', 'Es', 'Ul', 'Ve', 'Sha', 'Ne', 'Go', 'Pa', 'Ri'];
const MID = ['ra', 'li', 'no', 've', 'sha', 'mi', 'den', 'lo', 'ri', 'ka', 'tu', 'me'];
const END_F = ['a', 'e', 'ia', 'ith', 'in', 'wen', 'ua', 'is'];
const END_M = ['an', 'or', 'us', 'ek', 'im', 'ard', 'on', 'ul'];
const PLACE_A = ['Ash', 'Oak', 'Stone', 'River', 'Sun', 'Moon', 'Red', 'Green', 'Elder', 'Wolf', 'Salt', 'Mist', 'Gold', 'Thorn', 'High', 'Low', 'Wind', 'Reed', 'Bright', 'Deep'];
const PLACE_B = ['ford', 'haven', 'mere', 'holt', 'stead', 'wick', 'vale', 'moor', 'hearth', 'rest', 'fall', 'crest', 'home', 'watch'];

export function personName(rng: RngState, sex: 0 | 1): string {
  const mid = rnd(rng) < 0.45 ? rpick(rng, MID) : '';
  return rpick(rng, START) + mid + rpick(rng, sex === 0 ? END_F : END_M);
}

export function placeName(rng: RngState): string {
  return rpick(rng, PLACE_A) + rpick(rng, PLACE_B);
}
