/**
 * Zama relayer SDK, run in a Web Worker (public/fhe-worker.js, self-hosted SDK under /relayer-sdk).
 * Proving an encrypted input costs seconds of CPU; off the main thread the fight keeps its frame rate.
 * Every mode is on-chain, so the worker is started as soon as the player's account exists.
 */
import { SEPOLIA_RPC } from "./wallet";

let worker: Worker | null = null;
let readyP: Promise<void> | null = null;
let seq = 0;
const waiting = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();

function call<T = any>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const id = ++seq;
  return new Promise<T>((res, rej) => {
    waiting.set(id, { res, rej });
    worker!.postMessage({ id, op, ...args });
  });
}

function start(): Promise<void> {
  if (!readyP) {
    worker = new Worker(new URL("fhe-worker.js", document.baseURI).href);
    worker.onmessage = (ev) => {
      const { id, ok, value, error } = ev.data;
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (ok) w.res(value);
      else w.rej(new Error(error));
    };
    worker.onerror = (e) => console.warn("fhe worker", e.message);
    // with COOP/COEP (crossOriginIsolated) the proof runs on a thread pool; without it, one worker thread
    const thread = (globalThis as any).crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 0;
    readyP = call("init", { rpc: SEPOLIA_RPC, thread }).catch((e) => {
      readyP = null;
      worker?.terminate();
      worker = null;
      throw e;
    });
  }
  return readyP;
}

/** download + initialise the SDK now, so the first Commit doesn't wait for it */
export const prewarmFhe = () => start();

/** encrypt 8-bit (default) or 64-bit values for `contract`, bound to `user` (the msg.sender of the call) */
export async function fheEncrypt(contract: string, user: string, values: (number | bigint)[], bits: 8 | 64 = 8) {
  await start();
  return call<{ handles: string[]; proof: string }>("encrypt", { contract, user, values: values.map(String), bits });
}

/** public decryption through the Zama relayer: clear values + the KMS proof the contract checks */
export async function fhePublicDecrypt(handles: string[]) {
  await start();
  return call<{ clearValues: Record<string, bigint | number | boolean>; decryptionProof: string }>("publicDecrypt", { handles });
}

/** user decryption: only works for handles whose ACL allows `user` (Rage, Hidden Style, token balance) */
export async function fheUserDecrypt(
  pairs: { handle: string; contractAddress: string }[],
  user: string,
  signTypedData: (domain: any, types: any, message: any) => Promise<string>,
) {
  await start();
  const kp = await call<{ publicKey: string; privateKey: string }>("keypair");
  const contracts = [...new Set(pairs.map((p) => p.contractAddress))];
  const startTs = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip = await call<any>("eip712", { publicKey: kp.publicKey, contracts, start: startTs, days });
  const signature = await signTypedData(eip.domain, { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification }, eip.message);
  return call<Record<string, bigint | number | boolean>>("userDecrypt", {
    pairs,
    privateKey: kp.privateKey,
    publicKey: kp.publicKey,
    signature: signature.replace(/^0x/, ""),
    contracts,
    user,
    start: startTs,
    days,
  });
}

export const toHex = (u: Uint8Array | string) =>
  typeof u === "string" ? u : "0x" + Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
