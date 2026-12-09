/** Lazy loader for Zama's relayer SDK (self-hosted under /relayer-sdk). Every mode is on-chain, so the
 *  ~6 MB download is prewarmed as soon as the player's account exists. */
let instancePromise: Promise<any> | null = null;

function loadScript(src: string) {
  return new Promise<void>((res, rej) => {
    if ((window as any).relayerSDK) return res();
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => res();
    s.onerror = () => rej(new Error("Could not load the Zama relayer SDK"));
    document.head.appendChild(s);
  });
}

export function getFhe(network: unknown): Promise<any> {
  if (!instancePromise) {
    instancePromise = (async () => {
      const at = (f: string) => new URL(`relayer-sdk/${f}`, document.baseURI).href;
      await loadScript(at("relayer-sdk-js.umd.cjs"));
      const sdk = (window as any).relayerSDK;
      // explicit wasm locations (the bundle defaults to the site root). Proving an encrypted input is the slow
      // part: with COOP/COEP (crossOriginIsolated) it runs on a worker pool — the pool's script is
      // /workerHelpers.js at the site root, where the bundle looks for it; without isolation, one thread.
      const thread = (globalThis as any).crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 0;
      await sdk.initSDK({ tfheParams: at("tfhe_bg.wasm"), kmsParams: at("kms_lib_bg.wasm"), thread });
      return sdk.createInstance({ ...sdk.SepoliaConfig, network });
    })().catch((e) => {
      instancePromise = null;
      throw e;
    });
  }
  return instancePromise;
}

export const toHex = (u: Uint8Array | string) =>
  typeof u === "string" ? u : "0x" + Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
