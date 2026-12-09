/** Secret Commit rules — a plaintext mirror of BloodlockCore._seal() used by Practice mode and for UI hints.
 *  Ranked matches never use this: there the contract evaluates the same rules under FHE.
 *  Side 1 = sides[0]. Either side may be the attacker; the RPS outcome does not care who launched. */
export const STRIKE = 0,
  GRAB = 1,
  EVADE = 2;
export const MOVE_NAMES = ["STRIKE", "GRAB", "EVADE"] as const;
export const MOVE_HINT = ["beats GRAB", "beats EVADE", "beats STRIKE"] as const;
export const MAX_BET = 4,
  MAX_RAGE = 8,
  START_RAGE = 4,
  PLAYER_HP = 100,
  COMMITS = 3; // per fighter per match (BloodlockCore.COMMITS)

export interface ClashInput {
  move: number;
  bet: number;
  style: number;
  rage: number;
}
export interface ClashResult {
  outcome: number; // 0 draw, 1 side-2 wins, 2 side-1 wins
  damage: number;
  rage1: number;
  rage2: number;
  bet1: number;
  bet2: number;
}

export function resolveClash(a: ClashInput, b: ClashInput): ClashResult {
  const m1 = a.move <= 2 ? a.move : 0;
  const m2 = b.move <= 2 ? b.move : 0;
  const bet1 = Math.min(a.bet, MAX_BET, a.rage);
  const bet2 = Math.min(b.bet, MAX_BET, b.rage);
  const outcome = (m1 + 3 - m2) % 3;
  const aWins = outcome === 2,
    bWins = outcome === 1;
  const wb = aWins ? bet1 : bet2;
  let dmg = 10 + 8 * wb;
  const styleHit = aWins ? m1 === a.style : m2 === b.style;
  if (styleHit) dmg += Math.floor(dmg / 2);
  if (outcome === 0) dmg = 0;
  const r = (rage: number, bet: number, won: boolean) => Math.min(rage - bet + 1 + (won ? 1 : 0), MAX_RAGE);
  return { outcome, damage: dmg, rage1: r(a.rage, bet1, aWins), rage2: r(b.rage, bet2, bWins), bet1, bet2 };
}
