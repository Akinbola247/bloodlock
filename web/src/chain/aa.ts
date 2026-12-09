import { Interface, Wallet, hexlify, randomBytes, type Provider, type TransactionReceipt } from "ethers";
import accountAbi from "./BloodlockAccount.abi.json";

/**
 * Gasless play through account abstraction (EIP-7702).
 *
 * The player's key lives in this browser (no wallet, no seed phrase, never holds ETH). On first contact it
 * signs an EIP-7702 authorization that turns its own address into a BloodlockAccount; from then on every
 * game action is an EIP-712 signed `Execute` batch that the BLOODLOCK relayer submits and pays for.
 * Because the account code runs *as the player's address*, the game contracts see msg.sender = player:
 * Zama encrypted inputs, ACL grants and user decryption work exactly as with a normal wallet.
 */
export const RELAYER_URL = (import.meta.env.VITE_RELAYER_URL as string) || "/api/relay";

export interface Call {
  to: string;
  data: string;
}

const IFACE = new Interface(accountAbi as any);
const TYPES = {
  Execute: [
    { name: "calls", type: "Call[]" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  Call: [
    { name: "to", type: "address" },
    { name: "data", type: "bytes" },
  ],
};

export interface RelayerInfo {
  address: string;
  balance: string;
  chainId: number;
  account: string;
  sponsored: number;
}

export async function relayerInfo(): Promise<RelayerInfo | null> {
  try {
    const r = await fetch(RELAYER_URL, { method: "GET" });
    if (!r.ok) return null;
    return (await r.json()) as RelayerInfo;
  } catch {
    return null;
  }
}

export class GaslessAccount {
  readonly address: string;
  private delegated = false;
  private delegation?: Promise<void>;
  /** nonces count up inside one random 256-bit bitmap word on the account (one storage slot per 256 batches) */
  private nonceWord = 0n;
  private nonceBit = 256;
  /** every batch posted, by its first hash: the signed payload and every hash it has been relayed under */
  private posted = new Map<string, { payload: string; hashes: string[] }>();

  private nextNonce() {
    if (this.nonceBit >= 256) {
      this.nonceWord = BigInt(hexlify(randomBytes(31))) << 8n;
      this.nonceBit = 0;
    }
    return this.nonceWord + BigInt(this.nonceBit++);
  }

  constructor(
    private wallet: Wallet,
    private provider: Provider,
    readonly impl: string,
    private chainId: number,
  ) {
    this.address = wallet.address;
  }

  /** has this address already delegated to BloodlockAccount? (EIP-7702 code = 0xef0100 ‖ impl) */
  async isDelegated() {
    if (this.delegated) return true;
    const code = (await this.provider.getCode(this.address)).toLowerCase();
    this.delegated = code === "0xef0100" + this.impl.slice(2).toLowerCase();
    return this.delegated;
  }

  /** sign a batch of calls and hand it to the relayer; resolves with the transaction hash (not mined yet) */
  async exec(calls: Call[]): Promise<string> {
    // only the first batch carries the 7702 authorization; batches sent meanwhile wait for it to be mined
    if (this.delegation && !this.delegated) await this.delegation.catch(() => undefined);
    const firstContact = !(await this.isDelegated()) && !this.delegation;
    let settle: ((ok: boolean) => void) | undefined;
    if (firstContact) {
      // claimed synchronously after the last await, so a concurrent exec() sees it and waits
      const p = new Promise<void>((res, rej) => (settle = (ok) => (ok ? res() : rej(new Error("delegation failed")))));
      p.catch(() => undefined);
      this.delegation = p;
    } else if (!this.delegated && this.delegation) await this.delegation.catch(() => undefined);
    try {
      const nonce = this.nextNonce();
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 15 * 60);
      const signature = await this.wallet.signTypedData(
        { name: "BloodlockAccount", version: "1", chainId: this.chainId, verifyingContract: this.address },
        TYPES,
        { calls, nonce, deadline },
      );
      const data = IFACE.encodeFunctionData("execute", [calls, nonce, deadline, signature]);
      let authorization: unknown;
      if (firstContact) {
        const auth = await this.wallet.authorize({ address: this.impl, nonce: await this.provider.getTransactionCount(this.address), chainId: this.chainId });
        authorization = { address: auth.address, nonce: auth.nonce.toString(), chainId: auth.chainId.toString(), signature: auth.signature.serialized };
      }
      const payload = JSON.stringify({ account: this.address, data, authorization });
      const hash = await this.post(payload);
      this.posted.set(hash, { payload, hashes: [hash] });
      if (settle) {
        const s = settle;
        this.wait(hash).then(
          () => ((this.delegated = true), s(true)),
          () => ((this.delegation = undefined), s(false)),
        );
      }
      return hash;
    } catch (e) {
      if (settle) {
        this.delegation = undefined; // the next batch tries the authorization again
        settle(false);
      }
      throw e;
    }
  }

  private async post(payload: string): Promise<string> {
    const res = await fetch(RELAYER_URL, { method: "POST", headers: { "content-type": "application/json" }, body: payload });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.hash) throw new Error(body.error || `relayer refused (${res.status})`);
    return body.hash as string;
  }

  /**
   * Wait for a batch to be mined. A serverless relayer can, rarely, hand two batches the same relayer nonce on
   * different RPC backends; one of them then never mines. If none of a batch's hashes is known to the node after
   * ~30 s, the same signed batch is posted again: replay is impossible (the account's nonce bitmap), so at most one
   * copy executes and a stray duplicate just reverts.
   */
  wait(hash: string, timeoutMs = 180_000): Promise<TransactionReceipt> {
    let w = this.waits.get(hash);
    if (!w) {
      w = this.watch(hash, timeoutMs).finally(() => this.waits.delete(hash));
      this.waits.set(hash, w);
    }
    return w;
  }

  private waits = new Map<string, Promise<TransactionReceipt>>();

  private async watch(hash: string, timeoutMs: number): Promise<TransactionReceipt> {
    const entry = this.posted.get(hash) ?? { payload: "", hashes: [hash] };
    const t0 = Date.now();
    let lastSeen = Date.now();
    let reverted: TransactionReceipt | null = null;
    let revertedAt = 0;
    try {
      while (Date.now() - t0 < timeoutMs) {
        const rcs = await Promise.all(entry.hashes.map((h) => this.provider.getTransactionReceipt(h).catch(() => null)));
        const ok = rcs.find((r) => r && r.status === 1);
        if (ok) return ok;
        const bad = rcs.find((r) => r && r.status !== 1);
        if (bad) {
          // a reverted duplicate means another copy may have executed: give the others a few seconds
          if (!reverted) (reverted = bad), (revertedAt = Date.now());
          if (entry.hashes.length === 1 || Date.now() - revertedAt > 10_000) break;
        } else if (entry.payload && Date.now() - lastSeen > 30_000) {
          const known = await Promise.all(entry.hashes.map((h) => this.provider.getTransaction(h).catch(() => null)));
          if (known.some(Boolean)) lastSeen = Date.now();
          else {
            lastSeen = Date.now();
            const again = await this.post(entry.payload).catch(() => null);
            if (again) entry.hashes.push(again);
          }
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    } finally {
      this.posted.delete(hash);
    }
    if (reverted) throw new Error("transaction reverted");
    throw new Error("transaction not mined in time");
  }
}
