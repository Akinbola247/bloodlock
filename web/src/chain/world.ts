/**
 * BLOODLOCK: AFTER DARK, client side: the Rust Market district on Sepolia.
 *  - BloodlockWorld: keys, sealed caches, the encrypted hunt, Crack the Lock, relics
 *  - BloodlockCrews: crews, weekly points, captain-only encrypted treasuries
 *  - BloodlockAuction: sealed-bid relic auctions in cBLOOD
 * Every secret the player sends (a dig position, a code guess, a bid) is encrypted in the FHE worker first; every
 * answer (heat, hits, loot, rarity) comes back as a handle only this player can decrypt. Claims are proven with
 * the KMS-signed public decryption of one flag. Writes are sponsored batches through the player's 7702 account.
 */
import { Contract, type TransactionReceipt } from "ethers";
import worldAbi from "./BloodlockWorld.abi.json";
import crewsAbi from "./BloodlockCrews.abi.json";
import auctionAbi from "./BloodlockAuction.abi.json";
import deployment from "./deployment.json";
import { fheEncrypt, fhePublicDecrypt } from "./fhe";
import type { ChainBackend } from "./backend";
import type { Economy } from "./economy";
import { SEPOLIA_CHAIN_ID, type Account } from "./wallet";

export interface WorldAddresses {
  world: string;
  crews: string;
  auction: string;
  token: string;
  worldBlock: number;
}
export function worldAddresses(): WorldAddresses | undefined {
  const d = (deployment as any)[SEPOLIA_CHAIN_ID];
  return d?.world && d?.crews && d?.auction && d?.token ? { world: d.world, crews: d.crews, auction: d.auction, token: d.token, worldBlock: d.worldBlock ?? 0 } : undefined;
}

export const GRID_W = 16;
export const GRID_H = 8;
export const CACHES = 6;
export const MAX_KEYS = 15;
export const HEAT = ["COLD", "WARM", "HOT", "FOUND"] as const;
export const RARITY = ["COMMON", "RARE", "EPIC", "LEGENDARY"] as const;
export const RARITY_COLOR = ["#9aa3ad", "#4aa8ff", "#b36bff", "#ffb02e"];
/** relic kinds are public and cosmetic; the rarity is the secret */
export const RELICS = ["Danfo Hubcap", "Brass Padlock", "Suya Skewer", "Harmattan Shard", "Rust Crown", "Void Glyph", "Molten Coin", "Night Mask"];

export interface PlayerState {
  keys: number;
  fightsToday: number;
  nextDaily: number; // unix seconds; 0 = now
  heatH: string;
  digRound: number;
  hitsH: string;
  guessRound: number;
  relicCount: number;
  huntRound: number;
  lockRound: number;
  lockPot: number;
  lockGuesses: number;
}
export interface Relic {
  id: number;
  owner: string;
  kind: number;
  revealed: boolean;
  rarityH: string;
  rarity?: number; // decrypted (mine, shown to me, or revealed)
}
export interface Crew {
  id: number;
  name: string;
  captain: string;
  members: number;
  points: number;
}
export interface Auction {
  id: number;
  seller: string;
  relic: number;
  kind: number;
  revealed: boolean;
  endsAt: number;
  bids: number;
  state: number; // 1 open, 2 closing, 3 done
  mine: boolean;
  bid: boolean;
}

const ZERO = "0x" + "0".repeat(64);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OPERATOR_UNTIL = () => Math.floor(Date.now() / 1000) + 365 * 86400;
/**
 * A read that depends on the transaction just mined. Public RPCs are load-balanced and the next call can land on a
 * node a block behind (a new relic "does not exist" yet): retry until `ok` agrees, a few seconds at most.
 */
async function fresh<T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 8): Promise<T> {
  for (let k = 1; ; k++) {
    try {
      const v = await read();
      if (ok(v) || k >= tries) return v;
    } catch (e) {
      if (k >= tries) throw e;
    }
    await sleep(1500);
  }
}

export class WorldClient {
  world: Contract;
  crews: Contract;
  auction: Contract;

  constructor(
    private acc: Account,
    private be: ChainBackend,
    private econ: Economy,
    public addrs: WorldAddresses,
  ) {
    this.world = new Contract(addrs.world, worldAbi as any, acc.provider);
    this.crews = new Contract(addrs.crews, crewsAbi as any, acc.provider);
    this.auction = new Contract(addrs.auction, auctionAbi as any, acc.provider);
  }

  get me() {
    return this.acc.address;
  }

  private ev(rc: TransactionReceipt, c: Contract, name: string): any {
    for (const l of rc.logs) {
      try {
        const p = c.interface.parseLog(l);
        if (p?.name === name) return p.args;
      } catch {
        /* another contract's log */
      }
    }
    return null;
  }
  private send(c: Contract, method: string, args: unknown[], label: string) {
    return this.exec([{ c, method, args }], label);
  }
  /**
   * A sponsored batch. The relayer simulates it first, and right after the player's previous action that simulation
   * can run on a node a block behind (keys just claimed look like NoKeys): refusals that lag can explain are retried.
   */
  private async exec(calls: { c: Contract; method: string; args: unknown[] }[], label: string): Promise<TransactionReceipt> {
    for (let k = 1; ; k++) {
      try {
        return await this.be.sendCalls(calls, label);
      } catch (e: any) {
        const m = String(e?.shortMessage || e?.message || e);
        if (k >= 4 || !/NoKeys|Stale|WrongState|NotWinner|NotYours|no data present/.test(m)) throw e;
        await sleep(2500);
      }
    }
  }
  private decrypt(pairs: { handle: string; contractAddress: string }[]) {
    return this.econ.decrypt(pairs);
  }

  // ------------------------------------------------------------------ state
  async state(): Promise<PlayerState> {
    const [p, huntRound, lockRound, lockPot, lockGuesses] = await Promise.all([
      this.world.playerOf(this.me),
      this.world.huntRound(),
      this.world.lockRound(),
      this.world.lockPot(),
      this.world.lockGuesses(),
    ]);
    const last = Number(p[2]);
    return {
      keys: Number(p[0]),
      fightsToday: Number(p[1]),
      nextDaily: last ? last + 20 * 3600 : 0,
      heatH: p[3],
      digRound: Number(p[4]),
      hitsH: p[5],
      guessRound: Number(p[6]),
      relicCount: Number(p[7]),
      huntRound: Number(huntRound),
      lockRound: Number(lockRound),
      lockPot: Number(lockPot),
      lockGuesses: Number(lockGuesses),
    };
  }

  // ------------------------------------------------------------------ keys
  claimDaily() {
    return this.send(this.world, "claimDaily", [], "Claim 5 street keys");
  }

  /** a street fight is a Practice ladder match: once it is final on-chain, claim its keys */
  async claimFight(matchId: string) {
    for (let k = 0; k < 40 && Number((await this.be.ladder.matches(matchId)).status) !== 4; k++) await sleep(3000);
    return this.send(this.world, "claimFight", [matchId], "Street fight won: +2 keys");
  }

  // ------------------------------------------------------------------ caches
  /** open a sealed crate; returns the relic id, its decrypted loot and tier */
  async openCache(slot: number): Promise<{ relic: number; amount: number; tier: number; kind: number }> {
    const rc = await this.send(this.world, "openCache", [slot], "Open sealed cache");
    const e = this.ev(rc, this.world, "CacheOpened");
    const relic = Number(e.relic);
    const r = await fresh(
      () => this.world.relics(relic),
      (v: any) => v.owner.toLowerCase() === this.me.toLowerCase(),
    );
    const [amount, tier] = await this.decrypt([
      { handle: e.amount, contractAddress: this.addrs.world },
      { handle: r.rarity, contractAddress: this.addrs.world },
    ]);
    this.remember(relic);
    if (this.econ.balance !== null) this.econ.balance += Number(amount);
    return { relic, amount: Number(amount), tier: Number(tier), kind: Number(r.kind) };
  }

  // ------------------------------------------------------------------ the hunt
  /** dig at a grid cell (sent encrypted); returns 0 cold, 1 warm, 2 hot, 3 found */
  async dig(col: number, row: number): Promise<{ heat: number; round: number }> {
    const e = await fheEncrypt(this.addrs.world, this.me, [col, row]);
    const rc = await this.send(this.world, "dig", [e.handles[0], e.handles[1], e.proof], "Dig (encrypted position)");
    const d = this.ev(rc, this.world, "Dug");
    const [heat] = await this.decrypt([{ handle: d.heat, contractAddress: this.addrs.world }]);
    return { heat: Number(heat), round: Number(d.round) };
  }

  /** prove a FOUND (lock = false) or CRACKED (lock = true) flag with the KMS and take the prize */
  async claim(lock: boolean): Promise<{ prize: number; code?: number[] }> {
    const rc = await this.send(this.world, "askClaim", [lock], lock ? "Open the crack to the KMS" : "Open the find to the KMS");
    const handle: string = this.ev(rc, this.world, "Asked").handle;
    let r: Awaited<ReturnType<typeof fhePublicDecrypt>> | null = null;
    for (let k = 0; k < 12 && !r; k++) {
      try {
        r = await fhePublicDecrypt([handle]);
      } catch (e) {
        if (k === 11) throw e;
        await sleep(2500); // the gateway needs a few blocks to see the new ACL
      }
    }
    const clear = r!.clearValues[handle];
    if (!(clear === true || clear === 1n || clear === 1 || String(clear) === "true")) throw new Error("The KMS says this claim is not a win");
    const rc2 = await this.send(this.world, lock ? "claimLock" : "claimHunt", [true, r!.decryptionProof], lock ? "Claim the Lock pot" : "Claim the treasure");
    if (lock) {
      const e = this.ev(rc2, this.world, "LockCracked");
      if (this.econ.balance !== null) this.econ.balance += Number(e.pot);
      const opened = await fhePublicDecrypt([...e.code]).catch(() => null);
      return { prize: Number(e.pot), code: opened ? [...e.code].map((h: string) => Number(opened.clearValues[h])) : undefined };
    }
    const e = this.ev(rc2, this.world, "TreasureFound");
    const [prize] = await this.decrypt([{ handle: e.prize, contractAddress: this.addrs.world }]);
    if (this.econ.balance !== null) this.econ.balance += Number(prize);
    return { prize: Number(prize) };
  }

  // ------------------------------------------------------------------ the lock
  /** guess the 4-digit code (0-7 each, sent encrypted); returns how many digits sit in the right place */
  async guess(d: number[]): Promise<number> {
    const e = await fheEncrypt(this.addrs.world, this.me, d);
    const rc = await this.send(this.world, "guess", [...e.handles.slice(0, 4), e.proof], "Guess the Lock (encrypted)");
    const g = this.ev(rc, this.world, "Guessed");
    const [hits] = await this.decrypt([{ handle: g.hits, contractAddress: this.addrs.world }]);
    return Number(hits);
  }

  // ------------------------------------------------------------------ relics
  private get relicKey() {
    return `bloodlock.relics.${this.addrs.world}.${this.me}`;
  }
  private remember(id: number) {
    const ids = new Set(this.known());
    ids.add(id);
    localStorage.setItem(this.relicKey, JSON.stringify([...ids]));
  }
  private known(): number[] {
    try {
      return JSON.parse(localStorage.getItem(this.relicKey) || "[]");
    } catch {
      return [];
    }
  }

  /** my relics: the ones this browser knows + every relic moved to me (auction wins, gifts) since the world began */
  async relics(): Promise<Relic[]> {
    const scanKey = `${this.relicKey}.scan`;
    const head = (await this.acc.provider.getBlockNumber()) - 2;
    let from = Math.max(this.addrs.worldBlock, Number(localStorage.getItem(scanKey) || 0));
    const ids = new Set(this.known());
    try {
      while (from <= head) {
        const to = Math.min(head, from + 9000);
        const [moved, opened] = await Promise.all([
          this.world.queryFilter(this.world.filters.RelicMoved(null, null, this.me), from, to),
          this.world.queryFilter(this.world.filters.CacheOpened(this.me), from, to),
        ]);
        for (const l of moved) ids.add(Number((l as any).args.relic));
        for (const l of opened) ids.add(Number((l as any).args.relic));
        from = to + 1;
      }
      localStorage.setItem(scanKey, String(from));
    } catch (e) {
      console.warn("relic scan", e);
    }
    localStorage.setItem(this.relicKey, JSON.stringify([...ids]));
    const rows = await Promise.all([...ids].map((id) => this.relic(id)));
    return rows.filter((r) => r.owner.toLowerCase() === this.me.toLowerCase()).sort((a, b) => b.id - a.id);
  }

  async relic(id: number): Promise<Relic> {
    const r = await this.world.relics(id);
    return { id, owner: r.owner, kind: Number(r.kind), revealed: r.revealed, rarityH: r.rarity };
  }

  /** decrypt the rarity of relics I may read (one signature for all) */
  async rarities(rs: Relic[]) {
    const live = rs.filter((r) => r.rarityH && r.rarityH !== ZERO);
    if (!live.length) return;
    const v = await this.decrypt(live.map((r) => ({ handle: r.rarityH, contractAddress: this.addrs.world })));
    live.forEach((r, i) => (r.rarity = Number(v[i])));
  }

  revealRelic(id: number) {
    return this.send(this.world, "revealRelic", [id], `Reveal relic #${id} to everyone`);
  }
  /** a revealed relic's rarity, read from the public decryption */
  async publicRarity(r: Relic) {
    const out = await fhePublicDecrypt([r.rarityH]);
    r.rarity = Number(out.clearValues[r.rarityH]);
    return r.rarity;
  }

  // ------------------------------------------------------------------ crews
  async crewList(): Promise<{ crews: Crew[]; mine: number; leader: number; week: number }> {
    const [n, mine, week] = await Promise.all([this.crews.crewCount(), this.crews.crewOf(this.me), this.crews.week()]);
    const leader = Number(await this.crews.leader(week));
    const ids = Array.from({ length: Math.max(0, Number(n) - 1) }, (_, i) => i + 1);
    const crews = await Promise.all(
      ids.map(async (id) => {
        const [c, pts] = await Promise.all([this.crews.crews(id), this.crews.points(week, id)]);
        return { id, name: c.name as string, captain: c.captain as string, members: Number(c.members), points: Number(pts) };
      }),
    );
    crews.sort((a, b) => b.points - a.points || b.members - a.members);
    return { crews, mine: Number(mine), leader, week: Number(week) };
  }
  createCrew(name: string) {
    return this.send(this.crews, "createCrew", [name], `Found crew ${name}`);
  }
  joinCrew(id: number) {
    return this.send(this.crews, "joinCrew", [id], "Join crew");
  }
  leaveCrew() {
    return this.send(this.crews, "leaveCrew", [], "Leave crew");
  }
  /** the captain's view of the encrypted treasury */
  async treasury(id: number): Promise<number> {
    const h: string = await this.crews.treasuryOf(id);
    const [v] = await this.decrypt([{ handle: h, contractAddress: this.addrs.crews }]);
    return Number(v);
  }
  async payout(member: string, amount: number) {
    const e = await fheEncrypt(this.addrs.crews, this.me, [amount], 64);
    return this.send(this.crews, "payout", [member, e.handles[0], e.proof], "Pay a crew member (encrypted)");
  }

  // ------------------------------------------------------------------ auction
  async auctions(limit = 24): Promise<Auction[]> {
    const n = Number(await this.auction.auctionCount());
    const ids = Array.from({ length: Math.min(limit, n - 1) }, (_, i) => n - 1 - i);
    return Promise.all(
      ids.map(async (id) => {
        const [a, did] = await Promise.all([this.auction.auctions(id), this.auction.hasBid(id, this.me)]);
        const r = await this.world.relics(a.relic);
        return {
          id,
          seller: a.seller,
          relic: Number(a.relic),
          kind: Number(r.kind),
          revealed: r.revealed,
          endsAt: Number(a.endsAt),
          bids: Number(a.bids),
          state: Number(a.state),
          mine: a.seller.toLowerCase() === this.me.toLowerCase(),
          bid: did,
        };
      }),
    );
  }
  async list(relic: number, minutes: number) {
    const rc = await this.send(this.auction, "list", [relic, Math.round(minutes * 60)], `List relic #${relic} (sealed bids)`);
    return Number(this.ev(rc, this.auction, "Listed").auction);
  }
  /** a sealed bid: operator approval + the encrypted amount, one sponsored transaction */
  async bid(id: number, amount: number) {
    await this.econ.ensureStarter();
    const e = await fheEncrypt(this.addrs.auction, this.me, [amount], 64);
    const token = this.econ.token;
    await this.exec(
      [
        { c: token, method: "setOperator", args: [this.addrs.auction, OPERATOR_UNTIL()] },
        { c: this.auction, method: "bid", args: [id, e.handles[0], e.proof] },
      ],
      "Seal a bid",
    );
    if (this.econ.balance !== null) this.econ.balance = Math.max(0, this.econ.balance - amount);
  }
  /** after the end: open the winning seat (close), then settle with its KMS proof (finalize). Anyone may do both. */
  async settle(id: number): Promise<{ sold: boolean; winner?: string }> {
    let a = await this.auction.auctions(id);
    if (Number(a.state) === 1) {
      const rc = await this.send(this.auction, "close", [id], "Close the auction");
      if (this.ev(rc, this.auction, "Unsold")) return { sold: false };
      a = await fresh(
        () => this.auction.auctions(id),
        (v: any) => Number(v.state) !== 1,
      );
    }
    if (Number(a.state) === 2) {
      const h: string = a.bestSeat;
      let r: Awaited<ReturnType<typeof fhePublicDecrypt>> | null = null;
      for (let k = 0; k < 12 && !r; k++) {
        try {
          r = await fhePublicDecrypt([h]);
        } catch (e) {
          if (k === 11) throw e;
          await sleep(2500);
        }
      }
      const seat = Number(r!.clearValues[h]);
      const rc = await this.send(this.auction, "finalize", [id, seat, r!.decryptionProof], "Settle the auction (KMS proof)");
      return { sold: true, winner: this.ev(rc, this.auction, "Sold")?.winner };
    }
    return { sold: Number(a.state) === 3 };
  }
}
