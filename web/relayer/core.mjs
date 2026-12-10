// BLOODLOCK relayer — sponsors gas for players' EIP-7702 BloodlockAccount batches.
//
// A player signs an EIP-712 `Execute` batch with the key in their browser (and, the first time, an EIP-7702
// authorization that turns their address into a BloodlockAccount). This service checks the batch only
// touches BLOODLOCK contracts, simulates it, and submits it from the relayer key, paying the fee.
// The relayer can never act for a player: the account contract verifies the player's own signature.
import { Interface, JsonRpcProvider, Signature, Wallet, formatEther, getAddress, isHexString, verifyAuthorization } from "ethers";
import deployment from "../src/chain/deployment.json" with { type: "json" };
import accountAbi from "../src/chain/BloodlockAccount.abi.json" with { type: "json" };
import ladderAbi from "../src/chain/BloodlockLadder.abi.json" with { type: "json" };
import versusAbi from "../src/chain/BloodlockVersus.abi.json" with { type: "json" };
import worldAbi from "../src/chain/BloodlockWorld.abi.json" with { type: "json" };
import crewsAbi from "../src/chain/BloodlockCrews.abi.json" with { type: "json" };
import auctionAbi from "../src/chain/BloodlockAuction.abi.json" with { type: "json" };

const MAX_CALLS = 16;
const MAX_GAS = 12_000_000n;
const ACCOUNT = new Interface(accountAbi);
/**
 * sealClash costs ~1.1M gas when it is the first seal of a Commit but ~3.3–3.9M when it is the second (it then runs
 * the FHE resolve). In Versus both players seal at once, so the simulation can price the cheap path and the
 * transaction then lands second and runs out of gas. Unused gas is not charged: give every seal the heavy budget.
 */
const SEAL_SELECTOR = new Interface(ladderAbi).getFunction("sealClash").selector;
/** FHE-heavy calls: a floor in case the estimate ran on an RPC node that lags the delegation (unused gas is free) */
const HEAVY = new Map(
  [
    ["function claimStarter()", 1_500_000n],
    ["function claimReward(bool,uint256)", 2_500_000n],
    ["function stake(uint256,bytes32,bytes)", 3_000_000n],
    ["function settle(uint256)", 3_500_000n],
    // AFTER DARK (BloodlockWorld / Crews / Auction)
    ["function openCache(uint8)", 2_000_000n],
    ["function dig(bytes32,bytes32,bytes)", 1_200_000n],
    ["function guess(bytes32,bytes32,bytes32,bytes32,bytes)", 1_400_000n],
    ["function claimHunt(bool,bytes)", 1_500_000n],
    ["function claimLock(bool,bytes)", 1_500_000n],
    ["function askClaim(bool)", 400_000n],
    ["function claimFight(uint256)", 400_000n],
    ["function revealRelic(uint256)", 400_000n],
    ["function createCrew(string)", 700_000n],
    ["function payout(address,bytes32,bytes)", 1_800_000n],
    ["function list(uint256,uint64)", 900_000n],
    ["function bid(uint256,bytes32,bytes)", 1_800_000n],
    ["function close(uint256)", 500_000n],
    ["function finalize(uint256,uint8,bytes)", 7_000_000n],
  ].map(([sig, g]) => [new Interface([sig]).fragments[0].selector, g]),
);
/** every batch: the account's own signature check + call overhead */
const MIN_GAS = 200_000n;
const SEAL_GAS = 5_000_000n;
// every custom error the game can raise, so a refused batch comes back with a readable reason
const ERRORS = new Interface(
  [...accountAbi, ...ladderAbi, ...versusAbi, ...worldAbi, ...crewsAbi, ...auctionAbi].filter((f, i, all) => f.type === "error" && all.findIndex((g) => g.type === "error" && g.name === f.name) === i),
);

export function createRelayer(env = process.env) {
  const CHAIN_ID = Number(env.CHAIN_ID || 11155111); // Sepolia; another id only for a local test chain
  const key = env.RELAYER_PRIVATE_KEY;
  if (!key) throw new Error("RELAYER_PRIVATE_KEY is not set");
  const d = deployment[String(CHAIN_ID)] ?? {};
  const impl = getAddress(env.ACCOUNT_ADDRESS || d.account || "0x0000000000000000000000000000000000000000");
  const allowed = new Set(
    [env.LADDER_ADDRESS || d.ladder, env.VERSUS_ADDRESS || d.versus, env.MOVELOG_ADDRESS || d.moveLog, d.token, d.vault, d.lobby, d.world, d.crews, d.auction].filter(Boolean).map((a) => getAddress(a)),
  );
  const provider = new JsonRpcProvider(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", CHAIN_ID, { staticNetwork: true, cacheTimeout: -1 }); // no response cache: delegation state must be fresh
  const wallet = new Wallet(key, provider);
  const buckets = new Map(); // account -> { tokens, at }
  let nonce = null; // local nonce cursor (a long-running server sends many tx per block)
  let sponsored = 0;

  function allow(account) {
    const now = Date.now() / 1000;
    const b = buckets.get(account) ?? { tokens: 24, at: now };
    b.tokens = Math.min(24, b.tokens + (now - b.at) * 1.5); // ~1.5 batches / s sustained, bursts of 24
    b.at = now;
    buckets.set(account, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  function reason(e) {
    const data = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
    if (isHexString(data) && data.length >= 10) {
      try {
        const err = ERRORS.parseError(data);
        if (err) return err.name;
      } catch {
        /* not one of ours */
      }
    }
    return e?.shortMessage || e?.message || "simulation failed";
  }

  async function info() {
    return {
      address: wallet.address,
      balance: formatEther(await provider.getBalance(wallet.address)),
      chainId: CHAIN_ID,
      account: impl,
      sponsored,
    };
  }

  /** @returns {{status:number, body:object}} */
  async function relay(body) {
    let account;
    try {
      account = getAddress(String(body?.account));
    } catch {
      return { status: 400, body: { error: "bad account" } };
    }
    const data = body?.data;
    if (!isHexString(data) || data.length > 140_000) return { status: 400, body: { error: "bad data" } };
    if (!allow(account)) return { status: 429, body: { error: "slow down" } };

    // 1. the batch may only call BLOODLOCK contracts
    let calls;
    try {
      const tx = ACCOUNT.parseTransaction({ data });
      if (tx?.name !== "execute") throw new Error();
      calls = tx.args[0];
    } catch {
      return { status: 400, body: { error: "not an execute() batch" } };
    }
    if (!calls.length || calls.length > MAX_CALLS) return { status: 400, body: { error: "1..16 calls per batch" } };
    for (const c of calls) if (!allowed.has(getAddress(c.to))) return { status: 403, body: { error: `call to ${c.to} is not sponsored` } };

    // 2. first contact: an EIP-7702 authorization signed by this account, delegating to BloodlockAccount
    const isDelegated = async () => (await provider.getCode(account)).toLowerCase() === "0xef0100" + impl.slice(2).toLowerCase();
    let delegated = await isDelegated();
    // a load-balanced RPC node can be a block behind the delegation the client already saw mined: look again
    for (let k = 0; !delegated && !body.authorization && k < 3; k++) {
      await new Promise((r) => setTimeout(r, 1500));
      delegated = await isDelegated();
    }
    let authorizationList;
    if (body.authorization) {
      const a = body.authorization;
      try {
        const auth = { address: getAddress(a.address), nonce: BigInt(a.nonce), chainId: BigInt(a.chainId), signature: Signature.from(a.signature) };
        if (auth.address !== impl || auth.chainId !== BigInt(CHAIN_ID)) throw new Error("wrong delegate or chain");
        if (getAddress(verifyAuthorization(auth, auth.signature)) !== account) throw new Error("not signed by the account");
        if (!delegated) authorizationList = [auth];
      } catch (e) {
        return { status: 400, body: { error: "bad authorization: " + (e?.message || e) } };
      }
    } else if (!delegated) return { status: 400, body: { error: "account is not delegated yet — send an authorization" } };

    // 3. simulate: a batch that would revert is refused here, not paid for on-chain
    const req = authorizationList ? { to: account, data, type: 4, authorizationList } : { to: account, data };
    let gas;
    try {
      gas = await provider.estimateGas({ ...req, from: wallet.address });
    } catch (e) {
      return { status: 422, body: { error: reason(e) } };
    }
    // a node that has not seen the delegation yet estimates a call to an empty account (~50k): ask again
    for (let k = 0; !authorizationList && gas < 100_000n && k < 3; k++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const g2 = await provider.estimateGas({ ...req, from: wallet.address });
        if (g2 > gas) gas = g2;
      } catch {
        /* keep the first estimate */
      }
    }
    let gasLimit = (gas * 125n) / 100n + 25_000n;
    if (gasLimit < MIN_GAS) gasLimit = MIN_GAS;
    for (const c of calls) {
      const sel = String(c.data).slice(0, 10).toLowerCase();
      if (sel === SEAL_SELECTOR && gasLimit < SEAL_GAS) gasLimit = SEAL_GAS;
      const floor = HEAVY.get(sel);
      if (floor && gasLimit < floor) gasLimit = floor;
    }
    if (gasLimit > MAX_GAS) return { status: 422, body: { error: "batch too large" } };

    // 4. send from the relayer key — one at a time, so every transaction gets the next nonce
    return serial(() => send(req, gasLimit));
  }

  /** run fn after every earlier send has finished (nonces are assigned strictly in order) */
  let queue = Promise.resolve();
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  }

  async function send(req, gasLimit) {
    // Serverless hosts (Vercel) run concurrent requests in separate instances, so `serial()` cannot order them and
    // two instances may pick the same nonce. A conflict proves that nonce is taken: skip past it (never re-price —
    // that would replace another player's transaction) and retry after a little jitter.
    const ATTEMPTS = 8;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const tried = nonce;
      try {
        if (nonce === null) nonce = await provider.getTransactionCount(wallet.address, "pending");
        const tx = await wallet.sendTransaction({ ...req, gasLimit, nonce });
        nonce++;
        sponsored++;
        return { status: 200, body: { hash: tx.hash } };
      } catch (e) {
        const inner = e?.error?.message || e?.info?.error?.message || "";
        const m = String(inner || e?.shortMessage || e?.message || e);
        console.warn("send failed", attempt, nonce, m);
        if (!/nonce|replacement|already known|underpriced/i.test(m) || attempt === ATTEMPTS - 1) return { status: 502, body: { error: m } };
        const used = nonce ?? tried ?? 0;
        await new Promise((r) => setTimeout(r, 80 + Math.random() * 320));
        const pending = await provider.getTransactionCount(wallet.address, "pending").catch(() => 0);
        nonce = Math.max(pending, used + 1);
      }
    }
    return { status: 502, body: { error: "could not send" } };
  }

  return { info, relay, address: wallet.address };
}
