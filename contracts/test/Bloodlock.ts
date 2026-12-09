import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { BloodlockAccount, BloodlockLadder, BloodlockMoveLog, BloodlockVersus } from "../types";

const STRIKE = 0,
  GRAB = 1,
  EVADE = 2;
const DONE = 4n;

describe("BLOODLOCK (Ladder + Versus + gasless account + move log)", function () {
  let arena: BloodlockVersus;
  let ladder: BloodlockLadder;
  let moveLog: BloodlockMoveLog;
  let addr: string;
  let laddr: string;
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    // every FHE computation lives in one shared library, linked into both game contracts
    const rules = await (await ethers.getContractFactory("BloodlockRules")).deploy();
    const libraries = { BloodlockRules: await rules.getAddress() };
    arena = (await (await ethers.getContractFactory("BloodlockVersus", { libraries })).deploy()) as unknown as BloodlockVersus;
    ladder = (await (await ethers.getContractFactory("BloodlockLadder", { libraries })).deploy()) as unknown as BloodlockLadder;
    moveLog = (await (await ethers.getContractFactory("BloodlockMoveLog")).deploy()) as unknown as BloodlockMoveLog;
    addr = await arena.getAddress();
    laddr = await ladder.getAddress();
  });

  // ---------------------------------------------------------------- helpers
  async function enc1(who: { address: string }, v: number, to = addr) {
    return fhevm.createEncryptedInput(to, who.address).add8(v).encrypt();
  }
  async function enc2(who: { address: string }, a: number, b: number, to = addr) {
    return fhevm.createEncryptedInput(to, who.address).add8(a).add8(b).encrypt();
  }
  async function seal(who: HardhatEthersSigner, id: bigint, attacker: number, move: number, bet: number, c: any = arena) {
    const e = await enc2(who, move, bet, await c.getAddress());
    await (await c.connect(who).sealClash(id, attacker, e.handles[0], e.handles[1], e.inputProof)).wait();
  }
  /** fetches the relayer (mock) decryption proof and applies it, returns [outcome, damage] */
  async function resolve(id: bigint, c: any = arena) {
    const m = await c.matches(id);
    const [h1, h2] = [m.pendingOutcome, m.pendingDamage];
    const r = await fhevm.publicDecrypt([h1, h2]);
    const outcome = Number(r.clearValues[h1 as `0x${string}`]);
    const damage = Number(r.clearValues[h2 as `0x${string}`]);
    await (await c.resolveClash(id, outcome, damage, r.decryptionProof)).wait();
    return [outcome, damage];
  }
  /** one full Secret Commit in Versus: attacker side seals first, then the defender */
  async function commit(id: bigint, attacker: 0 | 1, m0: number, b0: number, m1: number, b1: number) {
    const [atk, def] = attacker === 0 ? [alice, bob] : [bob, alice];
    const [am, ab, dm, db] = attacker === 0 ? [m0, b0, m1, b1] : [m1, b1, m0, b0];
    await seal(atk, id, attacker, am, ab);
    await seal(def, id, attacker, dm, db);
    return resolve(id);
  }
  async function pvp(style1 = STRIKE, style2 = STRIKE, ranked = true) {
    const s1 = await enc1(alice, style1);
    await (await arena.connect(alice).createPvp(0, ranked, s1.handles[0], s1.inputProof)).wait();
    const id = await arena.matchCount();
    const s2 = await enc1(bob, style2);
    await (await arena.connect(bob).joinPvp(id, 1, s2.handles[0], s2.inputProof)).wait();
    return id;
  }
  async function rage(id: bigint, side: number, who: HardhatEthersSigner) {
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, (await arena.sides(id, side)).rage, addr, who));
  }
  async function bothReport(id: bigint, r0: number, r1 = r0) {
    await (await arena.connect(alice).reportRound(id, r0)).wait();
    await (await arena.connect(bob).reportRound(id, r1)).wait();
  }

  // ---------------------------------------------------------------- rules
  it("resolves the full STRIKE/GRAB/EVADE matrix under encryption", async function () {
    // [move side 0, move side 1, expected outcome] 0 draw, 1 side-1 wins, 2 side-0 wins
    const cases: [number, number, number][] = [
      [STRIKE, GRAB, 2],
      [GRAB, EVADE, 2],
      [EVADE, STRIKE, 2],
      [GRAB, STRIKE, 1],
      [EVADE, GRAB, 1],
      [STRIKE, EVADE, 1],
      [STRIKE, STRIKE, 0],
    ];
    // style = EVADE for both, so STRIKE/GRAB wins get no style bonus. 3 Commits per side -> 2 matches.
    let id = await pvp(EVADE, EVADE);
    let n = 0;
    for (const [m1, m2, want] of cases) {
      if (n === 6) {
        await (await arena.connect(alice).forfeit(id)).wait();
        id = await pvp(EVADE, EVADE);
      }
      const [outcome, damage] = await commit(id, (n++ % 2) as 0 | 1, m1, 0, m2, 0);
      expect(outcome, `${m1} vs ${m2}`).to.eq(want);
      const styleBonus = want === 2 ? m1 === EVADE : want === 1 ? m2 === EVADE : false;
      expect(damage).to.eq(want === 0 ? 0 : styleBonus ? 15 : 10);
    }
  });

  it("damage scales with the winner's sealed Rage bet and the Hidden Style bonus", async function () {
    const id = await pvp(STRIKE, EVADE); // alice's style = STRIKE
    // alice launches with STRIKE ×3 (her style), bob counters with GRAB ×4 -> alice wins (10 + 24) * 1.5 = 51
    const [outcome, damage] = await commit(id, 0, STRIKE, 3, GRAB, 4);
    expect(outcome).to.eq(2);
    expect(damage).to.eq(51);
    const rec = await arena.clashLog(id, 0);
    expect(rec.attacker).to.eq(0);
    expect(rec.damage).to.eq(51);
  });

  it("a defender who reads the Commit reverses the damage onto the attacker", async function () {
    const id = await pvp(EVADE, GRAB);
    // bob launches a secret GRAB, alice counters with STRIKE (beats GRAB) -> side 0 wins although side 1 attacked
    const [outcome, damage] = await commit(id, 1, STRIKE, 2, GRAB, 0);
    expect(outcome).to.eq(2);
    expect(damage).to.eq(10 + 16);
    expect((await arena.sides(id, 1)).commits).to.eq(1);
    expect((await arena.sides(id, 0)).commits).to.eq(0);
  });

  it("clamps the bet to the Rage you actually have and keeps Rage private", async function () {
    const id = await pvp(EVADE, EVADE);
    expect(await rage(id, 0, alice)).to.eq(4);
    const [, damage] = await commit(id, 0, STRIKE, 200, GRAB, 0); // absurd bet -> clamped to 4
    expect(damage).to.eq(10 + 8 * 4);
    // alice paid 4, +1 refill, +1 win -> 2 ; bob paid 0, +1 -> 5
    expect(await rage(id, 0, alice)).to.eq(2);
    expect(await rage(id, 1, bob)).to.eq(5);
    // bob cannot read alice's Rage
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, (await arena.sides(id, 0)).rage, addr, bob)).to.be.rejected;
  });

  it("treats out-of-range moves as STRIKE", async function () {
    const id = await pvp(EVADE, EVADE);
    expect((await commit(id, 0, 9, 0, GRAB, 0))[0]).to.eq(2);
  });

  it("allows exactly 3 Secret Commits per fighter and both seals must agree on the attacker", async function () {
    const id = await pvp();
    for (let i = 0; i < 3; i++) await commit(id, 0, STRIKE, 0, STRIKE, 0);
    expect((await arena.sides(id, 0)).commits).to.eq(3);
    const e = await enc2(alice, STRIKE, 0);
    await expect(arena.connect(alice).sealClash(id, 0, e.handles[0], e.handles[1], e.inputProof)).to.be.revertedWithCustomError(
      arena,
      "NoCommitsLeft",
    );
    // bob still has his 3; alice may not claim bob's Commit was hers
    await seal(bob, id, 1, GRAB, 0);
    const e2 = await enc2(alice, STRIKE, 0);
    await expect(arena.connect(alice).sealClash(id, 0, e2.handles[0], e2.handles[1], e2.inputProof)).to.be.revertedWithCustomError(
      arena,
      "BadArg",
    );
    await seal(alice, id, 1, STRIKE, 0);
    expect((await resolve(id))[0]).to.eq(2);
  });

  // ---------------------------------------------------------------- integrity
  it("rejects a forged decryption result", async function () {
    const id = await pvp(EVADE, EVADE);
    await seal(alice, id, 0, STRIKE, 0);
    await seal(bob, id, 0, GRAB, 0); // alice really wins
    const m = await arena.matches(id);
    const r = await fhevm.publicDecrypt([m.pendingOutcome, m.pendingDamage]);
    // bob tries to flip the outcome to "side 1 wins" with the genuine proof
    await expect(arena.connect(bob).resolveClash(id, 1, 99, r.decryptionProof)).to.be.reverted;
  });

  it("does not let anyone seal twice or seal in someone else's match", async function () {
    const id = await pvp();
    await seal(alice, id, 0, STRIKE, 0);
    const e = await enc2(alice, GRAB, 0);
    await expect(arena.connect(alice).sealClash(id, 0, e.handles[0], e.handles[1], e.inputProof)).to.be.revertedWithCustomError(
      arena,
      "AlreadySealed",
    );
    const c = await enc2(carol, GRAB, 0);
    await expect(arena.connect(carol).sealClash(id, 0, c.handles[0], c.handles[1], c.inputProof)).to.be.revertedWithCustomError(
      arena,
      "NotYourMatch",
    );
  });

  // ---------------------------------------------------------------- rounds
  it("plays best of 3: agreed reports count, a disputed report voids the round, 2 wins end the match", async function () {
    const id = await pvp(GRAB, EVADE);
    await commit(id, 0, STRIKE, 4, GRAB, 0); // a sealed Commit during round 1
    await bothReport(id, 1); // round 1 -> alice
    let a = await arena.sides(id, 0);
    expect(a.wins).to.eq(1);
    await bothReport(id, 1, 2); // they disagree -> void
    expect((await arena.sides(id, 0)).wins).to.eq(1);
    expect((await arena.sides(id, 1)).wins).to.eq(0);
    expect((await arena.matches(id)).round).to.eq(2);
    await bothReport(id, 2); // round 3 -> bob
    await bothReport(id, 1); // round 4 -> alice: 2 wins
    const m = await arena.matches(id);
    expect(m.status).to.eq(DONE);
    expect(m.winner).to.eq(alice.address);
    expect(await arena.pvpWins(alice.address)).to.eq(1);
    expect(await arena.pvpLosses(bob.address)).to.eq(1);
    a = await arena.sides(id, 0);
    expect(a.wins).to.eq(2);

    // verifiable fairness: after the match every sealed move, bet and style can be decrypted by anyone
    const c = await arena.clashLog(id, 0);
    const r = await fhevm.publicDecrypt([c.move1, c.move2, c.bet1]);
    expect(Number(r.clearValues[c.move1 as `0x${string}`])).to.eq(STRIKE);
    expect(Number(r.clearValues[c.move2 as `0x${string}`])).to.eq(GRAB);
    expect(Number(r.clearValues[c.bet1 as `0x${string}`])).to.eq(4);
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, (await arena.sides(id, 0)).style)).to.eq(GRAB);
  });

  it("keeps sealed moves secret while the match is running", async function () {
    const id = await pvp();
    await commit(id, 0, STRIKE, 1, GRAB, 0);
    const c = await arena.clashLog(id, 0);
    await expect(fhevm.publicDecrypt([c.move1])).to.be.rejected;
  });

  it("lets the honest player claim a win when the opponent stalls on a seal or a round report", async function () {
    let id = await pvp();
    await seal(alice, id, 0, STRIKE, 0);
    await expect(arena.connect(alice).claimTimeout(id)).to.be.revertedWithCustomError(arena, "TooEarly");
    await time.increase(11 * 60);
    await expect(arena.connect(bob).claimTimeout(id)).to.be.revertedWithCustomError(arena, "WrongStatus");
    await (await arena.connect(alice).claimTimeout(id)).wait();
    expect((await arena.matches(id)).winner).to.eq(alice.address);

    id = await pvp();
    await (await arena.connect(bob).reportRound(id, 2)).wait();
    await time.increase(11 * 60);
    await (await arena.connect(bob).claimTimeout(id)).wait();
    expect((await arena.matches(id)).winner).to.eq(bob.address);
  });

  // ---------------------------------------------------------------- solo ladder
  it("runs a ladder floor: Commits both ways against an FHE-random boss, two round wins climb", async function () {
    const s = await enc1(alice, EVADE, laddr);
    await (await ladder.connect(alice).startLadder(2, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    expect((await ladder.sides(id, 1)).hp).to.eq(60);
    expect((await ladder.sides(id, 1)).fighter).to.eq(0);

    // the player launches a Commit (the boss counters at random) ...
    await seal(alice, id, 0, GRAB, 2, ladder);
    const [o1] = await resolve(id, ladder);
    expect(o1).to.be.within(0, 2);
    // ... and counters one the boss launched (its secret style is FHE-random)
    await seal(alice, id, 1, STRIKE, 0, ladder);
    await resolve(id, ladder);
    expect((await ladder.sides(id, 0)).commits).to.eq(1);
    expect((await ladder.sides(id, 1)).commits).to.eq(1);

    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    const m = await ladder.matches(id);
    expect(m.status).to.eq(DONE);
    expect(m.winner).to.eq(alice.address);
    expect(await ladder.ladderFloor(alice.address)).to.eq(1);
    expect(await ladder.bestFloor(alice.address)).to.eq(1);
    expect(await ladder.activeMatch(alice.address)).to.eq(0);
    // the boss's sealed moves are revealed afterwards too
    const c = await ladder.clashLog(id, 1);
    const boss = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, c.move2));
    expect(boss).to.be.within(0, 2);
    // ... and the next floor's boss is tougher
    const s2 = await enc1(alice, EVADE, laddr);
    await (await ladder.connect(alice).startLadder(2, s2.handles[0], s2.inputProof)).wait();
    const id2 = await ladder.matchCount();
    expect((await ladder.sides(id2, 1)).hp).to.eq(75);
    expect((await ladder.sides(id2, 1)).fighter).to.eq(1);
  });

  it("ends the run on a loss (permadeath) and blocks double matches", async function () {
    const s = await enc1(alice, STRIKE, laddr);
    await (await ladder.connect(alice).startLadder(0, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    const s2 = await enc1(alice, STRIKE, laddr);
    await expect(ladder.connect(alice).startLadder(0, s2.handles[0], s2.inputProof)).to.be.revertedWithCustomError(
      ladder,
      "AlreadyInMatch",
    );
    await (await ladder.connect(alice).reportRound(id, 2)).wait();
    await (await ladder.connect(alice).reportRound(id, 2)).wait();
    expect((await ladder.matches(id)).winner).to.eq(ethers.ZeroAddress);
    expect(await ladder.ladderFloor(alice.address)).to.eq(0);
    await expect(ladder.connect(bob).reportRound(id, 1)).to.be.revertedWithCustomError(ladder, "WrongStatus");
  });

  // ---------------------------------------------------------------- practice (on-chain, unranked)
  it("practice ladder: same on-chain Commits and reveal on any floor, never touches the run", async function () {
    const s = await enc1(alice, GRAB, laddr);
    await expect(ladder.connect(alice).startPractice(1, 8, s.handles[0], s.inputProof)).to.be.revertedWithCustomError(ladder, "BadArg");
    await (await ladder.connect(alice).startPractice(1, 5, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    const m0 = await ladder.matches(id);
    expect(m0.ranked).to.eq(false);
    expect(m0.floor).to.eq(5);
    expect((await ladder.sides(id, 1)).hp).to.eq(60 + 5 * 15);
    expect((await ladder.sides(id, 1)).fighter).to.eq(1);
    // a sealed Commit against the FHE-random boss, verified with the KMS proof
    await seal(alice, id, 0, STRIKE, 1, ladder);
    const [o] = await resolve(id, ladder);
    expect(o).to.be.within(0, 2);
    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    const m = await ladder.matches(id);
    expect(m.status).to.eq(DONE);
    expect(m.winner).to.eq(alice.address);
    expect(await ladder.ladderFloor(alice.address)).to.eq(0);
    expect(await ladder.bestFloor(alice.address)).to.eq(0);
    // the reveal still happens
    const c = await ladder.clashLog(id, 0);
    expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint8, c.move1))).to.eq(STRIKE);
    // a practice forfeit does not end a ranked run either
    const r = await enc1(alice, GRAB, laddr);
    await (await ladder.connect(alice).startLadder(1, r.handles[0], r.inputProof)).wait();
    const rid = await ladder.matchCount();
    expect((await ladder.matches(rid)).ranked).to.eq(true);
    await (await ladder.connect(alice).reportRound(rid, 1)).wait();
    await (await ladder.connect(alice).reportRound(rid, 1)).wait();
    expect(await ladder.ladderFloor(alice.address)).to.eq(1);
    const p = await enc1(alice, GRAB, laddr);
    await (await ladder.connect(alice).startPractice(1, 0, p.handles[0], p.inputProof)).wait();
    await (await ladder.connect(alice).forfeit(await ladder.matchCount())).wait();
    expect(await ladder.ladderFloor(alice.address)).to.eq(1);
  });

  it("practice versus: a full on-chain duel that leaves W/L untouched", async function () {
    const id = await pvp(STRIKE, STRIKE, false);
    expect((await arena.matches(id)).ranked).to.eq(false);
    await commit(id, 0, STRIKE, 1, GRAB, 0);
    await bothReport(id, 1);
    await bothReport(id, 1);
    expect((await arena.matches(id)).status).to.eq(DONE);
    expect(await arena.pvpWins(alice.address)).to.eq(0);
    expect(await arena.pvpLosses(bob.address)).to.eq(0);
    // ranked duels still count
    const r = await pvp();
    await bothReport(r, 1);
    await bothReport(r, 1);
    expect(await arena.pvpWins(alice.address)).to.eq(1);
    expect(await arena.pvpLosses(bob.address)).to.eq(1);
  });

  // ---------------------------------------------------------------- on-chain move log
  it("hash-chains every move batch per player and lists players for the leaderboard", async function () {
    const b1 = "0x01020304";
    const b2 = "0x0a0b";
    await (await moveLog.connect(alice).log(laddr, 7, b1)).wait();
    await (await moveLog.connect(alice).log(laddr, 7, b2)).wait();
    await (await moveLog.connect(bob).log(laddr, 7, b1)).wait();
    const h1 = ethers.keccak256(ethers.concat([ethers.ZeroHash, b1]));
    const h2 = ethers.keccak256(ethers.concat([h1, b2]));
    const c = await moveLog.chains(laddr, 7, alice.address);
    expect(c.head).to.eq(h2);
    expect(c.batches).to.eq(2);
    expect(await moveLog.totalBatches()).to.eq(3);
    expect(await moveLog.playerCount()).to.eq(2);
    expect(await moveLog.players(0)).to.eq(alice.address);
  });

  // ---------------------------------------------------------------- gasless: EIP-7702 + relayer
  it("plays gasless: a zero-ETH key delegates to BloodlockAccount and a relayer pays for its moves", async function () {
    const impl = (await (await ethers.getContractFactory("BloodlockAccount")).deploy()) as unknown as BloodlockAccount;
    const implAddr = await impl.getAddress();
    const { chainId } = await ethers.provider.getNetwork();
    const player = ethers.Wallet.createRandom().connect(ethers.provider); // never holds ETH
    // the relayer signs raw type-4 transactions itself, as the real relayer service does
    const relayer = ethers.Wallet.createRandom().connect(ethers.provider);
    await (await carol.sendTransaction({ to: relayer.address, value: ethers.parseEther("10") })).wait();

    // nonces count up inside one random 256-bit bitmap word, as the client does (one storage slot for 256 batches)
    const base = (BigInt(ethers.hexlify(ethers.randomBytes(31))) << 8n);
    let k = 0n;
    const sign = async (calls: { to: string; data: string }[], nonce: bigint) => {
      const deadline = BigInt((await time.latest()) + 600);
      const sig = await player.signTypedData(
        { name: "BloodlockAccount", version: "1", chainId, verifyingContract: player.address },
        {
          Execute: [
            { name: "calls", type: "Call[]" },
            { name: "nonce", type: "uint256" },
            { name: "deadline", type: "uint256" },
          ],
          Call: [
            { name: "to", type: "address" },
            { name: "data", type: "bytes" },
          ],
        },
        { calls, nonce, deadline },
      );
      return impl.interface.encodeFunctionData("execute", [calls, nonce, deadline, sig]);
    };
    const execute = async (calls: { to: string; data: string }[], withAuth: boolean, nonce = base + k++) => {
      const data = await sign(calls, nonce);
      // first contact carries the EIP-7702 authorization (type 4); afterwards the EOA already runs the
      // account code and an ordinary type-2 transaction is enough
      const tx = await relayer.sendTransaction(
        withAuth
          ? { to: player.address, data, type: 4, authorizationList: [await player.authorize({ address: implAddr, nonce: 0, chainId })], gasLimit: 6_000_000 }
          : { to: player.address, data, gasLimit: 6_000_000 },
      );
      return tx.wait();
    };

    // 1st tx: delegate + start a ladder run (Hidden Style encrypted for the player's own address)
    const s = await enc1(player, GRAB, laddr);
    const rc = await execute([{ to: laddr, data: ladder.interface.encodeFunctionData("startLadder", [3, s.handles[0], s.inputProof]) }], true);
    expect(rc!.status).to.eq(1);
    expect((await ethers.provider.getCode(player.address)).toLowerCase()).to.eq("0xef0100" + implAddr.slice(2).toLowerCase());
    const id = await ladder.matchCount();
    expect((await ladder.sides(id, 0)).player).to.eq(player.address);

    // 2nd tx: a bulk batch — a move log entry and a sealed Secret Commit in one relayed transaction
    const e = await enc2(player, EVADE, 1, laddr);
    await execute(
      [
        { to: await moveLog.getAddress(), data: moveLog.interface.encodeFunctionData("log", [laddr, id, "0x0102"]) },
        { to: laddr, data: ladder.interface.encodeFunctionData("sealClash", [id, 0, e.handles[0], e.handles[1], e.inputProof]) },
      ],
      false,
    );
    expect((await ladder.matches(id)).status).to.eq(3n); // RESOLVING
    expect((await moveLog.chains(laddr, id, player.address)).batches).to.eq(1);
    expect(await ethers.provider.getBalance(player.address)).to.eq(0n);

    // the player's Rage is still private to the player's own key
    const rageHandle = (await ladder.sides(id, 0)).rage;
    await resolve(id, ladder);
    const r = await fhevm.userDecryptEuint(FhevmType.euint8, (await ladder.sides(id, 0)).rage, laddr, player as any);
    expect(r).to.be.within(0, 8);
    void rageHandle;

    // the bitmap: both used nonces share a word, the next one is free; a validly signed replay is refused
    const acct = impl.attach(player.address) as unknown as BloodlockAccount;
    expect(await acct.nonceUsed(base)).to.eq(true);
    expect(await acct.nonceUsed(base + 1n)).to.eq(true);
    expect(await acct.nonceUsed(base + 2n)).to.eq(false);
    const mlAddr = await moveLog.getAddress();
    const log = (b: string) => [{ to: mlAddr, data: moveLog.interface.encodeFunctionData("log", [laddr, id, b]) }];
    const replay = await sign(log("0x03"), base + 1n);
    await expect(relayer.sendTransaction({ to: player.address, data: replay, gasLimit: 500_000 })).to.be.reverted;
    // a nonce in an already-touched word is cheap: ~5k for the nonce instead of ~22k for a fresh slot
    const warm = await execute(log("0x04"), false); // word already used
    const cold = await execute(log("0x05"), false, BigInt(ethers.hexlify(ethers.randomBytes(31))) << 8n);
    expect(cold!.gasUsed - warm!.gasUsed).to.be.greaterThan(15_000n);
    console.log(`      move-log batch gas: ${warm!.gasUsed} (warm nonce word) vs ${cold!.gasUsed} (fresh word)`);

    // a tampered batch is refused
    const nonce = base + 200n;
    const deadline = BigInt((await time.latest()) + 600);
    const calls = [{ to: laddr, data: ladder.interface.encodeFunctionData("forfeit", [id]) }];
    const bad = impl.interface.encodeFunctionData("execute", [calls, nonce, deadline, "0x" + "11".repeat(65)]);
    await expect(relayer.sendTransaction({ to: player.address, data: bad, gasLimit: 500_000 })).to.be.reverted;
  });
});
