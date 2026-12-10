/**
 * The confidential economy and the lobby, client side:
 *  - cBLOOD (ERC-7984): balances are euint64 handles; only the holder decrypts theirs (Zama user decryption,
 *    signed with the player's own key, so the relayer, the opponent and we never see it)
 *  - BloodlockVault: Ranked rewards with an encrypted random bonus, sealed Versus wagers
 *  - BloodlockLobby: names, presence, challenges (events addressed to a player)
 * Every write is a sponsored transaction through the player's 7702 account (ChainBackend.sendCalls).
 */
import { Contract, hexlify, toUtf8Bytes, toUtf8String, type TransactionReceipt } from "ethers";
import tokenAbi from "./BloodToken.abi.json";
import vaultAbi from "./BloodlockVault.abi.json";
import lobbyAbi from "./BloodlockLobby.abi.json";
import deployment from "./deployment.json";
import { fheEncrypt, fheUserDecrypt } from "./fhe";
import type { ChainBackend } from "./backend";
import { SEPOLIA_CHAIN_ID, type Account } from "./wallet";

export interface EconomyAddresses {
  token: string;
  vault: string;
  lobby: string;
}
export function economyAddresses(): EconomyAddresses | undefined {
  const d = (deployment as any)[SEPOLIA_CHAIN_ID];
  return d?.token && d?.vault && d?.lobby ? { token: d.token, vault: d.vault, lobby: d.lobby } : undefined;
}

export interface Challenge {
  from: string;
  room: string;
  ranked: boolean;
  wager: boolean;
  block: number;
  tx: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ZERO = "0x" + "0".repeat(64);
/** operator approval for the vault (ERC-7984 setOperator): a year is plenty for a game session */
const OPERATOR_UNTIL = () => Math.floor(Date.now() / 1000) + 365 * 86400;

export class Economy {
  token: Contract;
  vault: Contract;
  lobby: Contract;
  /** last decrypted balance (null = still sealed in this session) */
  balance: number | null = null;
  private starter: Promise<unknown> | null = null;

  constructor(
    private acc: Account,
    private be: ChainBackend,
    public addrs: EconomyAddresses,
  ) {
    this.token = new Contract(addrs.token, tokenAbi as any, acc.provider);
    this.vault = new Contract(addrs.vault, vaultAbi as any, acc.provider);
    this.lobby = new Contract(addrs.lobby, lobbyAbi as any, acc.provider);
  }

  get address() {
    return this.acc.address;
  }

  private sign = (domain: any, types: any, message: any) => (this.acc.signer as any).signTypedData(domain, types, message) as Promise<string>;

  private eventArgs(rc: TransactionReceipt, c: Contract, name: string): any {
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

  /** decrypt handles this player is allowed to read (one signature, one KMS request) */
  async decrypt(pairs: { handle: string; contractAddress: string }[]): Promise<bigint[]> {
    const live = pairs.filter((p) => p.handle && p.handle !== ZERO);
    let out: Record<string, unknown> = {};
    // a permission granted in the block just mined reaches the Zama gateway a few seconds later: retry that refusal
    for (let k = 1; live.length; k++) {
      try {
        out = await fheUserDecrypt(live, this.acc.address, this.sign);
        break;
      } catch (e: any) {
        if (k >= 8 || !/not authorized/i.test(String(e?.message || e))) throw e;
        await sleep(2500);
      }
    }
    return pairs.map((p) => (p.handle && p.handle !== ZERO ? BigInt((out as any)[p.handle] ?? 0) : 0n));
  }

  // ------------------------------------------------------------------ cBLOOD
  /** the one-time 100 cBLOOD starter purse (sent once, in the background) */
  ensureStarter() {
    if (!this.starter)
      this.starter = (async () => {
        if (await this.token.claimed(this.acc.address)) return;
        await this.be.sendCalls([{ c: this.token, method: "claimStarter", args: [] }], "Starter purse: 100 cBLOOD");
      })().catch((e) => {
        this.starter = null;
        console.warn("starter", e);
      });
    return this.starter;
  }

  /** my balance, decrypted with my own key (nobody else can) */
  async readBalance(): Promise<number> {
    await this.ensureStarter();
    const h: string = await this.token.confidentialBalanceOf(this.acc.address);
    const [v] = await this.decrypt([{ handle: h, contractAddress: this.addrs.token }]);
    this.balance = Number(v);
    return this.balance;
  }

  // ------------------------------------------------------------------ vault
  /** claim the reward of a Ranked win; resolves with the public base and the decrypted total */
  async claimReward(isVersus: boolean, matchId: string): Promise<{ base: number; amount: number }> {
    const rc = await this.be.sendCalls([{ c: this.vault, method: "claimReward", args: [isVersus, matchId] }], "Claim cBLOOD reward");
    const ev = this.eventArgs(rc, this.vault, "Rewarded");
    const [amount] = await this.decrypt([{ handle: ev.amount, contractAddress: this.addrs.vault }]);
    if (this.balance !== null) this.balance += Number(amount);
    return { base: Number(ev.base), amount: Number(amount) };
  }

  /** seal my stake on a Versus match: operator approval + encrypted stake, one sponsored transaction */
  async stake(matchId: string, amount: number) {
    await this.ensureStarter();
    const e = await fheEncrypt(this.addrs.vault, this.acc.address, [amount], 64);
    await this.be.sendCalls(
      [
        { c: this.token, method: "setOperator", args: [this.addrs.vault, OPERATOR_UNTIL()] },
        { c: this.vault, method: "stake", args: [matchId, e.handles[0], e.proof] },
      ],
      "Seal wager",
    );
    if (this.balance !== null) this.balance = Math.max(0, this.balance - amount);
  }

  /**
   * Pay out a finished duel; resolves with the decrypted pot (0 = refunded / nothing matched).
   * One side sends the settlement (`leader`: the winner, or side 0 on a draw); the other waits for its Settled
   * event and decrypts the pot handle, which the vault made readable to both fighters.
   */
  async settle(matchId: string, leader: boolean): Promise<number> {
    // the vault pays out only once the duel is final on-chain (a forfeit / last round report may still be mining)
    for (let k = 0; k < 40 && Number((await this.be.versus.matches(matchId)).status) !== 4; k++) await sleep(3000);
    const fromEvent = async (): Promise<number | null> => {
      const head = (await this.acc.provider.getBlockNumber()) - 1;
      const logs = await this.vault.queryFilter(this.vault.filters.Settled(matchId), head - 2000, head);
      const last: any = logs[logs.length - 1];
      if (!last) return null;
      if (last.args.pot === ZERO) return 0;
      const [pot] = await this.decrypt([{ handle: last.args.pot, contractAddress: this.addrs.vault }]);
      return Number(pot);
    };
    if (!leader) {
      for (let k = 0; k < 15; k++) {
        const v = await fromEvent().catch(() => null);
        if (v !== null) return v;
        await sleep(4000);
      }
    }
    try {
      const rc = await this.be.sendCalls([{ c: this.vault, method: "settle", args: [matchId] }], "Settle wager");
      const ev = this.eventArgs(rc, this.vault, "Settled");
      this.balance = null;
      if (!ev || ev.pot === ZERO) return 0;
      const [pot] = await this.decrypt([{ handle: ev.pot, contractAddress: this.addrs.vault }]);
      return Number(pot);
    } catch (e) {
      // the rival settled first
      for (let k = 0; k < 5; k++) {
        const v = await fromEvent().catch(() => null);
        if (v !== null) return v;
        await sleep(3000);
      }
      throw e;
    }
  }

  // ------------------------------------------------------------------ lobby
  setName(name: string) {
    return this.be.sendCalls([{ c: this.lobby, method: "setName", args: [name.slice(0, 16)] }], "Fighter name").catch((e) => console.warn("name", e));
  }
  ping() {
    return this.be.sendCalls([{ c: this.lobby, method: "ping", args: [] }], "Presence").catch(() => undefined);
  }
  challenge(to: string, room: string, ranked: boolean, wager: boolean) {
    return this.be.sendCalls([{ c: this.lobby, method: "challenge", args: [to, hexlify(toUtf8Bytes(room.padEnd(5).slice(0, 5))), ranked, wager] }], "Send challenge");
  }
  answer(from: string, accepted: boolean) {
    return this.be.sendCalls([{ c: this.lobby, method: "answer", args: [from, accepted] }], accepted ? "Accept challenge" : "Decline challenge").catch(() => undefined);
  }
  /** challenges addressed to me in [fromBlock, toBlock] (explicit range: a load-balanced RPC node can lag "latest") */
  async inbox(fromBlock: number, toBlock: number): Promise<Challenge[]> {
    const logs = await this.lobby.queryFilter(this.lobby.filters.Challenged(null, this.acc.address), fromBlock, toBlock);
    return logs.map((l: any) => ({
      from: l.args.from,
      room: toUtf8String(l.args.room).replace(/\0/g, "").trim(),
      ranked: l.args.ranked,
      wager: l.args.wager,
      block: l.blockNumber,
      tx: l.transactionHash,
    }));
  }
  /** answers to the challenges I sent since `fromBlock` */
  async answers(fromBlock: number): Promise<{ to: string; accepted: boolean; block: number }[]> {
    const head = (await this.acc.provider.getBlockNumber()) - 2; // a load-balanced node may be a block or two behind
    if (fromBlock > head) return [];
    const logs = await this.lobby.queryFilter(this.lobby.filters.Answered(this.acc.address), fromBlock, head);
    return logs.map((l: any) => ({ to: l.args.to, accepted: l.args.accepted, block: l.blockNumber }));
  }
  /** everyone who has set a fighter name (the lobby's registry, from its deploy block) */
  async namedPlayers(): Promise<string[]> {
    const from = Number((deployment as any)[SEPOLIA_CHAIN_ID]?.lobbyBlock || 0);
    const head = (await this.acc.provider.getBlockNumber()) - 2;
    const out = new Set<string>();
    // public RPCs cap getLogs ranges: walk in chunks
    for (let a = from; a <= head; a += 40_000) {
      const logs = await this.lobby.queryFilter(this.lobby.filters.Named(), a, Math.min(head, a + 39_999));
      for (const l of logs as any[]) out.add(l.args.player);
    }
    return [...out];
  }
  async profiles(addrs: string[]): Promise<Map<string, { name: string; seen: number }>> {
    const m = new Map<string, { name: string; seen: number }>();
    if (!addrs.length) return m;
    const [names, seen] = await this.lobby.profiles(addrs);
    addrs.forEach((a, i) => m.set(a.toLowerCase(), { name: names[i], seen: Number(seen[i]) }));
    return m;
  }
  blockNumber() {
    return this.acc.provider.getBlockNumber();
  }
}
