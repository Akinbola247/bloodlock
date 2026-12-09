import { BrowserProvider, JsonRpcProvider, Wallet, formatEther, type Signer, type Provider } from "ethers";
import { GaslessAccount } from "./aa";

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_RPC = (import.meta.env.VITE_SEPOLIA_RPC as string) || "https://ethereum-sepolia-rpc.publicnode.com";
const BURNER_KEY = "bloodlock.burner.v1";

export interface Account {
  /** gasless = in-browser key + EIP-7702 account, fees paid by the BLOODLOCK relayer (the default) */
  kind: "injected" | "burner" | "gasless";
  address: string;
  signer: Signer;
  provider: Provider;
  /** EIP-1193 object or RPC url, as the relayer SDK wants for `network` */
  network: unknown;
  /** present for kind "gasless" */
  aa?: GaslessAccount;
}

declare global {
  interface Window {
    ethereum?: any;
  }
}

export const hasInjected = () => typeof window !== "undefined" && !!window.ethereum;

export async function connectInjected(): Promise<Account> {
  if (!window.ethereum) throw new Error("No browser wallet found");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  const chainHex = "0x" + SEPOLIA_CHAIN_ID.toString(16);
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
  } catch (e: any) {
    if (e?.code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainHex,
            chainName: "Sepolia",
            nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: [SEPOLIA_RPC],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
    } else throw e;
  }
  const provider = new BrowserProvider(window.ethereum);
  const signer = await provider.getSigner();
  return { kind: "injected", address: await signer.getAddress(), signer, provider, network: window.ethereum };
}

function burnerKey(): Wallet {
  let key: string | null = null;
  try {
    key = localStorage.getItem(BURNER_KEY);
  } catch {
    /* storage unavailable */
  }
  const w = key ? new Wallet(key) : Wallet.createRandom();
  if (!key) {
    try {
      localStorage.setItem(BURNER_KEY, w.privateKey);
    } catch {
      /* ignore */
    }
  }
  return new Wallet(w.privateKey);
}

/** Does this browser already hold a fighter key? (onboarding shows "welcome back" instead of "creating") */
export function hasLocalKey() {
  try {
    return !!localStorage.getItem(BURNER_KEY);
  } catch {
    return false;
  }
}

/**
 * The default account: a key that lives in this browser, upgraded to a BloodlockAccount with EIP-7702.
 * No wallet, no seed phrase, no ETH — every transaction is sponsored by the relayer.
 */
export function connectGasless(accountImpl: string): Account {
  // no response cache: the 7702 delegation check and receipts must be fresh
  const provider = new JsonRpcProvider(SEPOLIA_RPC, SEPOLIA_CHAIN_ID, { staticNetwork: true, cacheTimeout: -1 });
  const signer = burnerKey().connect(provider);
  const aa = new GaslessAccount(signer, provider, accountImpl, SEPOLIA_CHAIN_ID);
  return { kind: "gasless", address: signer.address, signer, provider, network: SEPOLIA_RPC, aa };
}

/** A throwaway key kept in this browser only — lets players fight without wallet popups. */
export function connectBurner(): Account {
  let key: string | null = null;
  try {
    key = localStorage.getItem(BURNER_KEY);
  } catch {
    /* storage unavailable */
  }
  const provider = new JsonRpcProvider(SEPOLIA_RPC, SEPOLIA_CHAIN_ID, { staticNetwork: true });
  const w = key ? new Wallet(key) : Wallet.createRandom();
  if (!key) {
    try {
      localStorage.setItem(BURNER_KEY, w.privateKey);
    } catch {
      /* ignore */
    }
  }
  const signer = new Wallet(w.privateKey, provider);
  return { kind: "burner", address: signer.address, signer, provider, network: SEPOLIA_RPC };
}

export async function balanceOf(acc: Account) {
  return formatEther(await acc.provider.getBalance(acc.address));
}

export const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
