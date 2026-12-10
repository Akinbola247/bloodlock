/* BLOODLOCK FHE worker: runs Zama's relayer SDK off the main thread.
 * Encrypting a Secret Commit builds a zero-knowledge proof of the ciphertext, which takes seconds of CPU; doing it
 * here keeps the fight rendering at full frame rate while a move is being sealed.
 * Messages in:  { id, op: "init", rpc, thread } | { id, op: "encrypt", contract, user, values }
 *               { id, op: "publicDecrypt", handles } | { id, op: "keypair" }
 *               { id, op: "eip712", publicKey, contracts, start, days }
 *               { id, op: "userDecrypt", pairs, privateKey, publicKey, signature, contracts, user, start, days }
 * Messages out: { id, ok: true, value } | { id, ok: false, error }
 */
/* global importScripts, relayerSDK */
importScripts("relayer-sdk/relayer-sdk-umd.js");

let ready = null;
const hex = (u) => (typeof u === "string" ? u : "0x" + Array.from(u, (b) => b.toString(16).padStart(2, "0")).join(""));
const at = (f) => new URL("relayer-sdk/" + f, self.location.href).href;

function init(rpc, thread) {
  if (!ready) {
    ready = (async () => {
      await relayerSDK.initSDK({ tfheParams: at("tfhe_bg.wasm"), kmsParams: at("kms_lib_bg.wasm"), thread });
      return relayerSDK.createInstance({ ...relayerSDK.SepoliaConfig, network: rpc });
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

const ops = {
  init: (m) => init(m.rpc, m.thread).then(() => true),
  async encrypt(m) {
    const fhe = await ready;
    const input = fhe.createEncryptedInput(m.contract, m.user);
    for (const v of m.values) {
      if (m.bits === 64) input.add64(BigInt(v));
      else input.add8(Number(v));
    }
    const r = await input.encrypt();
    return { handles: r.handles.map(hex), proof: hex(r.inputProof) };
  },
  async publicDecrypt(m) {
    const fhe = await ready;
    const r = await fhe.publicDecrypt(m.handles);
    return { clearValues: r.clearValues, decryptionProof: hex(r.decryptionProof) };
  },
  async keypair() {
    const fhe = await ready;
    return fhe.generateKeypair();
  },
  async eip712(m) {
    const fhe = await ready;
    return fhe.createEIP712(m.publicKey, m.contracts, m.start, m.days);
  },
  async userDecrypt(m) {
    const fhe = await ready;
    return fhe.userDecrypt(m.pairs, m.privateKey, m.publicKey, m.signature, m.contracts, m.user, m.start, m.days);
  },
};

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    const value = await ops[m.op](m);
    self.postMessage({ id: m.id, ok: true, value });
  } catch (e) {
    self.postMessage({ id: m.id, ok: false, error: String((e && (e.message || e.shortMessage)) || e) });
  }
};
