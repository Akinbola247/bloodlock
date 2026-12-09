import { Contract, type TransactionReceipt } from "ethers";
import ladderAbi from "./BloodlockLadder.abi.json";
import versusAbi from "./BloodlockVersus.abi.json";
import moveLogAbi from "./BloodlockMoveLog.abi.json";
import deployment from "./deployment.json";
import { MAX_RAGE } from "./rules";
import { bossHp } from "../data/fighters";
import { getFhe, toHex } from "./fhe";
import { SEPOLIA_CHAIN_ID, type Account } from "./wallet";

export type Stage = (msg: string) => void;

/** the public result of one Secret Commit */
export interface CommitOutcome {
  /** 0 draw, 1 side 1 won, 2 side 0 won (contract convention) */
  outcome: number;
  damage: number;
  /** sealed until the match ends (the results screen decrypts them from the public reveal) */
  oppMove?: number;
  oppBet?: number;
  txs?: string[];
}

export interface LadderStart {
  /** resolves when the match exists on-chain (the fight starts before that) */
  matchId: Promise<string>;
  floor: number;
  bossFighter: number;
  bossHp: number;
}

/** a transaction as the HUD's live chain feed shows it */
export interface TxEvent {
  id: number;
  label: string;
  state: "signing" | "relayed" | "mined" | "failed";
  hash?: string;
  error?: string;
}

export interface Backend {
  kind: "practice" | "ranked";
  address?: string;
  onTx?: (e: TxEvent) => void;
  startLadder(fighter: number, style: number, stage: Stage): Promise<LadderStart>;
  createPvp(fighter: number, style: number, stage: Stage): Promise<string>;
  joinPvp(matchId: string, fighter: number, style: number, stage: Stage): Promise<void>;
  /** seal my half of a Secret Commit (attacker: who launched it); resolves with the public outcome */
  sealCommit(matchId: string, mySide: 0 | 1, attacker: 0 | 1, move: number, bet: number, stage: Stage): Promise<CommitOutcome>;
  /** result: 1 side 0 won, 2 side 1 won, 3 draw */
  reportRound(matchId: string, result: 1 | 2 | 3): Promise<void>;
  /** post a batch of brawl moves (on-chain, gasless, fire-and-forget) */
  logMoves(matchId: string, batch: Uint8Array): void;
  /** Practice ladder bookkeeping when a match ends (its floor is kept in this browser) */
  finishMatch(won: boolean): void;
  forfeit(matchId: string): Promise<void>;
  ladderFloor(): Promise<number>;
  /** after a match: every sealed move decrypted from the public reveal */
  revealHistory?(matchId: string): Promise<{ m1: number; b1: number; m2: number; b2: number; attacker: number; outcome: number; damage: number }[]>;
}

// ===================================================================== on-chain (Zama FHEVM on Sepolia): Practice + Ranked
export interface Deployment {
  ladder: string;
  versus: string;
  moveLog: string;
  account: string;
}
/** the v2 deployment (Secret Commits + rounds + move log + 7702 account); older deployments are ignored */
export function arenaAddresses(): Deployment | undefined {
  const d = (deployment as any)[SEPOLIA_CHAIN_ID];
  const env = import.meta.env;
  const ladder = (env.VITE_LADDER_ADDRESS as string) || d?.ladder;
  const versus = (env.VITE_VERSUS_ADDRESS as string) || d?.versus;
  const moveLog = (env.VITE_MOVELOG_ADDRESS as string) || d?.moveLog;
  const account = (env.VITE_ACCOUNT_ADDRESS as string) || d?.account;
  return ladder && versus && moveLog && account ? { ladder, versus, moveLog, account } : undefined;
}
export const LADDER_ABI = ladderAbi as any;
export const VERSUS_ABI = versusAbi as any;
export const MOVELOG_ABI = moveLogAbi as any;

let txSeq = 0;

/**
 * Every mode is on-chain. Ranked counts for the ladder run, W/L and the leaderboard; Practice (and the training
 * room) plays the very same contracts — FHE-random boss, sealed Commits, KMS-verified results, move log, reveal —
 * as unranked matches (`startPractice`, `createPvp(…, ranked = false)`).
 */
export class ChainBackend implements Backend {
  /** set before each match from the menu's Practice / Ranked toggle */
  ranked = true;
  get kind(): "practice" | "ranked" {
    return this.ranked ? "ranked" : "practice";
  }
  address: string;
  ladder: Contract;
  versus: Contract;
  moveLog: Contract;
  /** the contract the current match lives on */
  contract: Contract;
  onTx?: (e: TxEvent) => void;
  /** every hash this match produced (results screen) */
  hashes: string[] = [];
  /** the last Secret Commit's on-chain verification, sent in the background: the contract accepts the next
   *  seal / round report only once it has landed */
  private settling: Promise<unknown> = Promise.resolve();
  /** a finished training room being closed on-chain in the background */
  private closing: Promise<unknown> = Promise.resolve();
  private practiceFloor = Number(localStorage.getItem("bloodlock.practice.floor") || 0);

  constructor(
    private acc: Account,
    addrs: Deployment,
  ) {
    this.address = acc.address;
    this.ladder = new Contract(addrs.ladder, LADDER_ABI, acc.signer);
    this.versus = new Contract(addrs.versus, VERSUS_ABI, acc.signer);
    this.moveLog = new Contract(addrs.moveLog, MOVELOG_ABI, acc.signer);
    this.contract = this.ladder;
  }
  get gasless() {
    return !!this.acc.aa;
  }
  useLadder() {
    this.contract = this.ladder;
  }
  useVersus() {
    this.contract = this.versus;
  }

  private async enc(values: number[]) {
    const fhe = await getFhe(this.acc.network);
    const input = fhe.createEncryptedInput(await this.contract.getAddress(), this.acc.address);
    for (const v of values) input.add8(v);
    const r = await input.encrypt();
    return { handles: r.handles.map(toHex), proof: toHex(r.inputProof) };
  }

  /**
   * Send one contract call: through the gasless account + relayer (default), or the connected wallet.
   * Every step is reported to the HUD's chain feed.
   */
  private async send(c: Contract, method: string, args: unknown[], label: string, stage?: Stage): Promise<TransactionReceipt> {
    const ev: TxEvent = { id: ++txSeq, label, state: "signing" };
    const emit = () => this.onTx?.({ ...ev });
    emit();
    try {
      let hash: string;
      let wait: () => Promise<TransactionReceipt | null>;
      if (this.acc.aa) {
        stage?.(`${label}: signing (gas sponsored)…`);
        hash = await this.acc.aa.exec([{ to: await c.getAddress(), data: c.interface.encodeFunctionData(method, args) }]);
        wait = () => this.acc.aa!.wait(hash);
      } else {
        stage?.(`${label}: confirm in wallet…`);
        const tx = await (c.connect(this.acc.signer) as any)[method](...args);
        hash = tx.hash;
        wait = () => tx.wait();
      }
      ev.state = "relayed";
      ev.hash = hash;
      this.hashes.push(hash);
      emit();
      stage?.(`${label}: mining ${hash.slice(0, 10)}…`);
      const rc = await wait();
      if (!rc || rc.status !== 1) throw new Error(`${label} reverted`);
      ev.state = "mined";
      emit();
      return rc;
    } catch (e: any) {
      ev.state = "failed";
      ev.error = e?.shortMessage || e?.message || String(e);
      emit();
      throw e;
    }
  }

  /**
   * send() for calls the match cannot do without (seal, verify, round report, start). Public RPCs are load-balanced
   * and a node a block behind makes the relayer's simulation refuse a valid call (e.g. WrongStatus right after the
   * previous step was mined) — so retry a few times; errors no retry can fix stop at once.
   */
  private async sendRetry(c: Contract, method: string, args: unknown[], label: string, stage?: Stage, tries = 5): Promise<TransactionReceipt> {
    for (let k = 1; ; k++) {
      try {
        return await this.send(c, method, args, label, stage);
      } catch (e: any) {
        const msg = String(e?.shortMessage || e?.message || e);
        if (k >= tries || FINAL_ERRORS.test(msg)) throw e;
        stage?.(`${label}: chain catching up, retrying…`);
        await sleep(3000 * k);
      }
    }
  }

  /** background send for the move log / round reports: never blocks the fight */
  private fire(c: Contract, method: string, args: unknown[], label: string, critical = false) {
    return (critical ? this.sendRetry(c, method, args, label) : this.send(c, method, args, label)).then(
      () => undefined,
      (e) => console.warn(label, e),
    );
  }

  async startLadder(fighter: number, style: number, stage: Stage): Promise<LadderStart> {
    const floor = await this.ladderFloor();
    const { matchId } = await this.openLadder(fighter, floor, style, this.ranked, this.ranked ? "Enter ladder" : "Enter practice", stage);
    return { matchId, floor, bossFighter: floor % 4, bossHp: bossHp(floor) };
  }

  /** the training room: an unranked floor-1 match on the Ladder contract, closed when you leave */
  async startTraining(fighter: number, style: number, stage: Stage): Promise<{ matchId: Promise<string> }> {
    return this.openLadder(fighter, 0, style, false, "Open training room", stage);
  }

  /**
   * Encrypt the Hidden Style and open the match. The fight starts right away; the id arrives once it is mined
   * (wrapped in an object: an async function would otherwise wait for the inner promise).
   */
  private async openLadder(fighter: number, floor: number, style: number, ranked: boolean, label: string, stage: Stage): Promise<{ matchId: Promise<string> }> {
    this.useLadder();
    stage("Encrypting your Hidden Style…");
    const e = await this.enc([style]);
    const call = ranked ? ["startLadder", [fighter, e.handles[0], e.proof]] : ["startPractice", [fighter, floor, e.handles[0], e.proof]];
    const matchId = this.sendRetry(this.ladder, call[0] as string, call[1] as unknown[], label).then((rc) =>
      this.eventArg(rc, "MatchCreated", "matchId").toString(),
    );
    matchId.catch(() => undefined);
    return { matchId };
  }

  /** close a finished training room on-chain without holding up the menu */
  closeInBackground(matchId: Promise<string>) {
    this.closing = matchId
      .then((id) => this.forfeit(id))
      .catch((e) => console.warn("close training", e));
  }

  /**
   * Before a new match: close a leftover one. A leftover Practice / training match is closed silently; a Ranked
   * one is only forfeited if `confirmRanked` agrees (it ends the run). Returns false if the player declined.
   */
  async clearStale(which: "ladder" | "versus", confirmRanked: (id: string) => boolean | Promise<boolean>, stage: Stage): Promise<boolean> {
    await this.closing;
    const id = await this.activeMatch(which);
    if (id === "0") return true;
    const c = which === "ladder" ? this.ladder : this.versus;
    const m = await c.matches(id);
    if (m.ranked && !(await confirmRanked(id))) return false;
    stage(m.ranked ? "Forfeiting the old match…" : "Closing your last practice match…");
    const prev = this.contract;
    this.contract = c;
    try {
      if (Number(m.status) === 1) await this.sendRetry(c, "cancelPvp", [id], "Close lobby", stage);
      else await this.forfeit(id);
    } catch (e) {
      // someone (the rival, a background close) may have finished it meanwhile — fine if it is gone
      if ((await this.activeMatch(which)) !== "0") throw e;
    } finally {
      this.contract = prev;
    }
    return true;
  }

  /** an unfinished ladder / training match of this player, as the chain records it (for resuming after a reload) */
  async openLadderMatch(): Promise<OpenMatch | null> {
    const id = await this.activeMatch("ladder");
    if (id === "0") return null;
    const [m, a, b] = await Promise.all([this.ladder.matches(id), this.ladder.sides(id, 0), this.ladder.sides(id, 1)]);
    const status = Number(m.status);
    if (status !== 2 && status !== 3) return null;
    return {
      id,
      ranked: Boolean(m.ranked),
      floor: Number(m.floor),
      round: Number(m.round),
      wins: [Number(a.wins), Number(b.wins)],
      commits: [Number(a.commits), Number(b.commits)],
      fighter: Number(a.fighter),
      bossFighter: Number(b.fighter),
      bossHp: Number(b.hp),
      resolving: status === 3,
    };
  }

  /** a reload can interrupt a Secret Commit between its seal and its KMS-verified result: finish it */
  async settlePending(matchId: string, stage: Stage) {
    const c = this.contract;
    const m = await c.matches(matchId);
    if (Number(m.status) !== 3) return;
    stage("Finishing the last Secret Commit (Zama KMS)…");
    const fhe = await getFhe(this.acc.network);
    const r: any = await retry(() => fhe.publicDecrypt([m.pendingOutcome, m.pendingDamage]), 8, 2500);
    await this.sendRetry(c, "resolveClash", [matchId, Number(r.clearValues[m.pendingOutcome]), Number(r.clearValues[m.pendingDamage]), r.decryptionProof], "Verify result", stage);
  }

  async createPvp(fighter: number, style: number, stage: Stage) {
    this.useVersus();
    stage("Encrypting your Hidden Style…");
    const e = await this.enc([style]);
    const rc = await this.sendRetry(this.versus, "createPvp", [fighter, this.ranked, e.handles[0], e.proof], this.ranked ? "Open lobby" : "Open practice lobby", stage);
    return this.eventArg(rc, "MatchCreated", "matchId").toString();
  }

  async joinPvp(matchId: string, fighter: number, style: number, stage: Stage) {
    this.useVersus();
    stage("Encrypting your Hidden Style…");
    const e = await this.enc([style]);
    await this.sendRetry(this.versus, "joinPvp", [matchId, fighter, e.handles[0], e.proof], "Join match", stage);
  }

  async sealCommit(matchId: string, _mySide: 0 | 1, attacker: 0 | 1, move: number, bet: number, stage: Stage): Promise<CommitOutcome> {
    const c = this.contract;
    await this.settling;
    const before = await c.matches(matchId);
    const idx = Number(before.clashIndex);
    stage("Encrypting your choice + Rage bet with FHE…");
    const e = await this.enc([move, bet]);
    const txs: string[] = [];
    const rc = await this.sendRetry(c, "sealClash", [matchId, attacker, e.handles[0], e.handles[1], e.proof], "Seal Secret Commit", stage);
    txs.push(rc.hash);
    // wait until both halves are sealed (Ladder: same tx — the boss seals with FHE randomness)
    let m = await c.matches(matchId);
    let waited = 0;
    while (Number(m.status) === 2 && Number(m.clashIndex) === idx) {
      stage(`Sealed 🔒 waiting for your rival's seal… ${waited}s`);
      await sleep(3000);
      waited += 3;
      m = await c.matches(matchId);
    }
    if (Number(m.status) === 3) {
      const [h1, h2] = [m.pendingOutcome, m.pendingDamage];
      stage("Zama KMS decrypting the outcome (never the moves)…");
      const fhe = await getFhe(this.acc.network);
      const r: any = await retry(() => fhe.publicDecrypt([h1, h2]), 8, 2500);
      const outcome = Number(r.clearValues[h1]);
      const damage = Number(r.clearValues[h2]);
      // The KMS-signed result is final: show it now and verify it on-chain in the background (the contract
      // checks the signatures, so nobody — us included — can post a different result).
      const verify = async () => {
        for (let k = 1; k <= 6; k++) {
          try {
            await this.send(c, "resolveClash", [matchId, outcome, damage, r.decryptionProof], "Verify result");
            return;
          } catch (err) {
            // the rival may have submitted the proof first — fine as long as the Commit moved on
            const now = await c.matches(matchId);
            if (!(Number(now.clashIndex) === idx && Number(now.status) === 3)) return;
            if (k === 6) return console.warn("resolveClash", err);
            await sleep(3000 * k);
          }
        }
      };
      this.settling = verify();
      return { outcome, damage, txs };
    }
    // the rival already verified it
    const rec = await c.clashLog(matchId, idx);
    return { outcome: Number(rec.outcome), damage: Number(rec.damage), txs };
  }

  reportRound(matchId: string, result: 1 | 2 | 3) {
    return this.settling.then(() => this.fire(this.contract, "reportRound", [matchId, result], `Round result`, true));
  }

  logMoves(matchId: string, batch: Uint8Array) {
    void this.contract.getAddress().then((game) => this.fire(this.moveLog, "log", [game, matchId, toHex(batch)], "Move log"));
  }

  finishMatch(won: boolean) {
    if (this.ranked || this.contract !== this.ladder) return; // Ranked progress lives on-chain
    this.practiceFloor = won ? (this.practiceFloor + 1) % 8 : 0;
    localStorage.setItem("bloodlock.practice.floor", String(this.practiceFloor));
  }

  async forfeit(matchId: string) {
    await this.settling;
    await this.sendRetry(this.contract, "forfeit", [matchId], "Forfeit");
  }

  async ladderFloor() {
    if (!this.ranked) return this.practiceFloor;
    return Number(await this.ladder.ladderFloor(this.acc.address));
  }

  async revealHistory(matchId: string) {
    const m = await this.contract.matches(matchId);
    const n = Number(m.clashIndex);
    if (!n) return [];
    const recs = await Promise.all(Array.from({ length: n }, (_, i) => this.contract.clashLog(matchId, i)));
    // one KMS request for every sealed move and bet of the match
    const hs: string[] = recs.flatMap((c: any) => [c.move1, c.bet1, c.move2, c.bet2]);
    const fhe = await getFhe(this.acc.network);
    const r: any = await retry(() => fhe.publicDecrypt(hs), 6, 3000);
    const v = (h: string) => Number(r.clearValues[h]);
    return recs.map((c: any) => ({
      m1: v(c.move1),
      b1: v(c.bet1),
      m2: v(c.move2),
      b2: v(c.bet2),
      attacker: Number(c.attacker),
      outcome: Number(c.outcome),
      damage: Number(c.damage),
    }));
  }

  async activeMatch(which: "ladder" | "versus" = "ladder"): Promise<string> {
    return (await (which === "ladder" ? this.ladder : this.versus).activeMatch(this.acc.address)).toString();
  }

  private eventArg(rc: TransactionReceipt, name: string, arg: string) {
    for (const log of rc.logs) {
      try {
        const p = this.contract.interface.parseLog(log);
        if (p?.name === name) return p.args[arg];
      } catch {
        /* other contract */
      }
    }
    throw new Error(`${name} event not found`);
  }
}

export interface OpenMatch {
  id: string;
  ranked: boolean;
  floor: number;
  /** rounds completed */
  round: number;
  wins: [number, number];
  commits: [number, number];
  fighter: number;
  bossFighter: number;
  bossHp: number;
  /** a Secret Commit is sealed and waiting for its KMS-verified result */
  resolving: boolean;
}

export interface LeaderRow {
  address: string;
  bestFloor: number;
  clears: number;
  wins: number;
  losses: number;
}

export async function leaderboard(ladder: Contract, versus: Contract, moveLog: Contract): Promise<LeaderRow[]> {
  const n = Math.min(Number(await moveLog.playerCount()), 200);
  const addrs: string[] = await Promise.all(Array.from({ length: n }, (_, i) => moveLog.players(i)));
  const rows = await Promise.all(
    addrs.map(async (a) => {
      const [bf, cl, w, l] = await Promise.all([ladder.bestFloor(a), ladder.ladderClears(a), versus.pvpWins(a), versus.pvpLosses(a)]);
      return { address: a, bestFloor: Number(bf), clears: Number(cl), wins: Number(w), losses: Number(l) };
    }),
  );
  return rows
    .filter((r) => r.bestFloor || r.clears || r.wins || r.losses)
    .sort((x, y) => y.clears - x.clears || y.bestFloor - x.bestFloor || y.wins - x.wins);
}

export const MAX_RAGE_UI = MAX_RAGE;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** contract errors that a retry cannot fix */
const FINAL_ERRORS = /AlreadySealed|AlreadyInMatch|NotYourMatch|NoCommitsLeft|BadArg|BadFighter|BadSignature|not sponsored|bad authorization/;

async function retry<T>(fn: () => Promise<T>, n: number, wait: number): Promise<T> {
  let last: unknown;
  for (let i = 0; i < n; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await sleep(wait);
    }
  }
  throw last;
}
