import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm, network } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { BloodlockAuction, BloodlockCrews, BloodlockLadder, BloodlockWorld, BloodToken } from "../types";

/** storage slots of BloodlockWorld's encrypted secrets (see the layout check in the first test) */
const SLOT = { huntX: 23, huntY: 24, codeA: 26 };

describe("BLOODLOCK: AFTER DARK (world, crews, auction)", function () {
  let ladder: BloodlockLadder;
  let token: BloodToken;
  let world: BloodlockWorld;
  let crews: BloodlockCrews;
  let auction: BloodlockAuction;
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;
  let taddr: string, waddr: string, caddr: string, aaddr: string;
  let wired: any;

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const rules = await (await ethers.getContractFactory("BloodlockRules")).deploy();
    ladder = (await (
      await ethers.getContractFactory("BloodlockLadder", { libraries: { BloodlockRules: await rules.getAddress() } })
    ).deploy()) as unknown as BloodlockLadder;
    token = (await (await ethers.getContractFactory("BloodToken")).deploy()) as unknown as BloodToken;
    taddr = await token.getAddress();
    const wr = await (await ethers.getContractFactory("WorldRules")).deploy();
    const ws = await (await ethers.getContractFactory("WorldSeal")).deploy();
    const libraries = { WorldRules: await wr.getAddress(), WorldSeal: await ws.getAddress() };
    world = (await (
      await ethers.getContractFactory("BloodlockWorld", { libraries })
    ).deploy(taddr, await ladder.getAddress())) as unknown as BloodlockWorld;
    waddr = await world.getAddress();
    crews = (await (await ethers.getContractFactory("BloodlockCrews")).deploy(taddr, waddr)) as unknown as BloodlockCrews;
    caddr = await crews.getAddress();
    auction = (await (await ethers.getContractFactory("BloodlockAuction")).deploy(taddr, waddr)) as unknown as BloodlockAuction;
    aaddr = await auction.getAddress();
    wired = await (await world.wire(caddr, aaddr)).wait();
    await (await token.setMinter(waddr, true)).wait();
    await (await token.setMinter(caddr, true)).wait();
  });

  // ---------------------------------------------------------------- helpers
  const purse = async (who: HardhatEthersSigner) => {
    const h = await token.confidentialBalanceOf(who.address);
    if (h === ethers.ZeroHash) return 0;
    return Number(await fhevm.userDecryptEuint(FhevmType.euint64, h, taddr, who));
  };
  const keys = async (who: HardhatEthersSigner) => Number((await world.playerOf(who.address))[0]);
  /** test-only peek at a secret the contract never shares (the mock coprocessor's debugger) */
  const peek = async (slot: number) =>
    Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, await ethers.provider.getStorage(waddr, slot)));
  const later = async (s: number) => {
    await network.provider.send("evm_increaseTime", [s]);
    await network.provider.send("evm_mine");
  };
  async function practiceWin(who: HardhatEthersSigner) {
    const s = await fhevm.createEncryptedInput(await ladder.getAddress(), who.address).add8(0).encrypt();
    await (await ladder.connect(who).startPractice(0, 0, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    await (await ladder.connect(who).reportRound(id, 1)).wait();
    await (await ladder.connect(who).reportRound(id, 1)).wait();
    return id;
  }
  async function dig(who: HardhatEthersSigner, x: number, y: number) {
    const e = await fhevm.createEncryptedInput(waddr, who.address).add8(x).add8(y).encrypt();
    await (await world.connect(who).dig(e.handles[0], e.handles[1], e.inputProof)).wait();
    const h = (await world.playerOf(who.address))[3]; // heat
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, waddr, who));
  }
  async function guess(who: HardhatEthersSigner, d: number[]) {
    const e = await fhevm.createEncryptedInput(waddr, who.address).add8(d[0]).add8(d[1]).add8(d[2]).add8(d[3]).encrypt();
    await (await world.connect(who).guess(e.handles[0], e.handles[1], e.handles[2], e.handles[3], e.inputProof)).wait();
    const h = (await world.playerOf(who.address))[5]; // hits
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, waddr, who));
  }
  async function openCache(who: HardhatEthersSigner, slot = 0) {
    const tx = await (await world.connect(who).openCache(slot)).wait();
    const ev = tx!.logs.map((l) => world.interface.parseLog(l)).find((l) => l?.name === "CacheOpened")!;
    return { relic: ev.args.relic as bigint, amount: ev.args.amount as string, serial: ev.args.serial as bigint };
  }

  // ---------------------------------------------------------------- keys
  it("keys: daily grant every 20 h, street-fight wins once per match, capped", async function () {
    expect(await peek(SLOT.huntX)).to.be.lessThan(16); // layout check: these slots hold the secrets
    expect(await peek(SLOT.huntY)).to.be.lessThan(8);
    expect(await peek(SLOT.codeA)).to.be.lessThan(8);

    await (await world.connect(alice).claimDaily()).wait();
    expect(await keys(alice)).to.eq(5);
    await expect(world.connect(alice).claimDaily()).to.be.revertedWithCustomError(world, "TooSoon");
    await later(20 * 3600);
    await (await world.connect(alice).claimDaily()).wait();
    expect(await keys(alice)).to.eq(10);

    const id = await practiceWin(alice);
    await expect(world.connect(bob).claimFight(id)).to.be.revertedWithCustomError(world, "NotWinner");
    await (await world.connect(alice).claimFight(id)).wait();
    expect(await keys(alice)).to.eq(12);
    await expect(world.connect(alice).claimFight(id)).to.be.revertedWithCustomError(world, "Claimed");
    for (let i = 0; i < 3; i++) await (await world.connect(alice).claimFight(await practiceWin(alice))).wait();
    expect(await keys(alice)).to.eq(15); // MAX_KEYS
    expect((await world.playerOf(alice.address)).fightsToday).to.eq(4);

    await expect(world.connect(bob).openCache(0)).to.be.revertedWithCustomError(world, "NoKeys");
  });

  // ---------------------------------------------------------------- caches + relics
  it("sealed caches: loot minted to the opener only, relic rarity private until revealed", async function () {
    await (await world.connect(alice).claimDaily()).wait();
    const { relic, amount, serial } = await openCache(alice, 2);
    const loot = Number(await fhevm.userDecryptEuint(FhevmType.euint64, amount, waddr, alice));
    expect(loot).to.be.within(6, 120 + 15);
    expect(await purse(alice)).to.eq(loot);
    await expect(fhevm.userDecryptEuint(FhevmType.euint64, amount, waddr, bob)).to.be.rejected;

    const r = await world.relics(relic);
    expect(r.owner).to.eq(alice.address);
    const rarity = Number(await fhevm.userDecryptEuint(FhevmType.euint8, r.rarity, waddr, alice));
    expect(rarity).to.be.within(0, 3);
    // the loot matches the tier's range
    const base = [6, 18, 45, 120][rarity];
    expect(loot).to.be.within(base, base + 15);
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, r.rarity, waddr, bob)).to.be.rejected;
    await expect(fhevm.publicDecrypt([r.rarity])).to.be.rejected;
    expect((await openCache(alice, 2)).serial).to.eq(serial + 1n); // respawned sealed

    // a private look for one buyer
    await expect(world.connect(bob).showRelic(relic, bob.address)).to.be.revertedWithCustomError(world, "NotYours");
    await (await world.connect(alice).showRelic(relic, bob.address)).wait();
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, r.rarity, waddr, bob))).to.eq(rarity);
    // then to everyone
    await (await world.connect(alice).revealRelic(relic)).wait();
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, r.rarity)).to.eq(BigInt(rarity));
    // give it away
    await (await world.connect(alice).moveRelic(relic, carol.address)).wait();
    expect((await world.relics(relic)).owner).to.eq(carol.address);
    await expect(world.connect(alice).moveRelic(relic, alice.address)).to.be.revertedWithCustomError(world, "NotYours");
  });

  // ---------------------------------------------------------------- the hunt
  it("the hunt: encrypted hot/cold answers, then a KMS-proven claim", async function () {
    const tx = await peek(SLOT.huntX);
    const ty = await peek(SLOT.huntY);
    await (await world.connect(alice).claimDaily()).wait();
    // far away: cold
    const fx = tx < 8 ? 15 : 0;
    const fy = ty < 4 ? 7 : 0;
    expect(await dig(alice, fx, fy)).to.eq(Math.abs(fx - tx) + Math.abs(fy - ty) <= 5 ? 1 : 0);
    // one step off: hot
    expect(await dig(alice, tx === 15 ? 14 : tx + 1, ty)).to.eq(2);
    // a cold player cannot claim
    await (await world.connect(bob).claimDaily()).wait();
    await dig(bob, fx, fy);
    {
      const p = await fhevm.publicDecrypt([await askClaim(bob, false)]);
      await expect(world.connect(bob).claimHunt(true, p.decryptionProof)).to.be.reverted; // the proof says false
      await expect(world.connect(bob).claimHunt(false, p.decryptionProof)).to.be.revertedWithCustomError(world, "NotWinner");
    }
    // found
    expect(await dig(alice, tx, ty)).to.eq(3);
    await expect(world.connect(alice).claimHunt(true, "0x")).to.be.revertedWithCustomError(world, "Stale");
    const h = await askClaim(alice, false);
    const p = await fhevm.publicDecrypt([h]);
    expect(p.clearValues[h as `0x${string}`]).to.eq(true);
    await (await world.connect(alice).claimHunt(true, p.decryptionProof)).wait();
    const won = await purse(alice);
    expect(won).to.be.within(60, 60 + 63);
    expect(await world.huntRound()).to.eq(1);
    // the claim is spent and the old round is closed
    await expect(world.connect(alice).claimHunt(true, p.decryptionProof)).to.be.revertedWithCustomError(world, "Stale");
    await expect(world.connect(alice).askClaim(false)).to.be.revertedWithCustomError(world, "Stale");
  });

  /** open my FOUND / CRACKED flag to the KMS; the handle to decrypt comes from the Asked event */
  async function askClaim(who: HardhatEthersSigner, lock: boolean): Promise<string> {
    const rc = await (await world.connect(who).askClaim(lock)).wait();
    const ev = rc!.logs.map((l) => world.interface.parseLog(l)).find((l) => l?.name === "Asked")!;
    expect(ev.args.player).to.eq(who.address);
    expect(ev.args.lock).to.eq(lock);
    return ev.args.handle;
  }

  // ---------------------------------------------------------------- the lock
  it("crack the lock: encrypted guesses, private hit counts, pot grows, proven crack opens the old code", async function () {
    const code: number[] = [];
    for (let i = 0; i < 4; i++) code.push(await peek(SLOT.codeA + i));
    await (await world.connect(alice).claimDaily()).wait();
    await (await world.connect(bob).claimDaily()).wait();

    const wrong = code.map((d) => (d + 1) % 8);
    expect(await guess(bob, wrong)).to.eq(0);
    expect(await guess(bob, [code[0], code[1], wrong[2], wrong[3]])).to.eq(2);
    expect(await guess(bob, [code[0], code[1], code[2], 9])).to.eq(3); // out-of-range digits never match
    const bh = (await world.playerOf(bob.address))[5];
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, bh, waddr, alice)).to.be.rejected;
    expect(await world.lockPot()).to.eq(330);

    expect(await guess(alice, code)).to.eq(4);
    expect(await world.lockPot()).to.eq(340);
    const h = await askClaim(alice, true);
    const p = await fhevm.publicDecrypt([h]);
    const tx = await (await world.connect(alice).claimLock(true, p.decryptionProof)).wait();
    expect(await purse(alice)).to.eq(340);
    expect(await world.lockRound()).to.eq(1);
    expect(await world.lockPot()).to.eq(300);
    // the old code is public now
    const ev = tx!.logs.map((l) => world.interface.parseLog(l)).find((l) => l?.name === "LockCracked")!;
    const opened = ev.args.code as string[];
    for (let i = 0; i < 4; i++) expect(await fhevm.publicDecryptEuint(FhevmType.euint8, opened[i])).to.eq(BigInt(code[i]));
    // bob's guesses were for the old round
    await expect(world.connect(bob).askClaim(true)).to.be.revertedWithCustomError(world, "Stale");
  });

  // ---------------------------------------------------------------- crews
  it("crews: points from fight wins, leading crew loots +25 %, 10 % tax into a captain-only treasury", async function () {
    await (await crews.connect(alice).createCrew("LAGOS NIGHT")).wait();
    await expect(crews.connect(alice).createCrew("AGAIN")).to.be.revertedWithCustomError(crews, "InCrew");
    await expect(crews.connect(bob).createCrew("")).to.be.revertedWithCustomError(crews, "BadArg");
    await (await crews.connect(bob).joinCrew(1)).wait();
    await (await crews.connect(carol).createCrew("RUST")).wait();
    expect((await crews.crews(1)).members).to.eq(2);
    await expect(crews.connect(bob).addPoint(bob.address)).to.be.revertedWithCustomError(crews, "NotWorld");

    expect(await crews.bonusFor(bob.address)).to.eq(false);
    await (await world.connect(bob).claimFight(await practiceWin(bob))).wait();
    const w = await crews.week();
    expect(await crews.points(w, 1)).to.eq(1);
    expect(await crews.leader(w)).to.eq(1);
    expect(await crews.bonusFor(bob.address)).to.eq(true);
    expect(await crews.bonusFor(carol.address)).to.eq(false);

    // bob opens a cache: tier base + random, +25 % for the leading crew; 10 % of that goes to the treasury
    const { relic, amount } = await openCache(bob, 0);
    const loot = Number(await fhevm.userDecryptEuint(FhevmType.euint64, amount, waddr, bob));
    const rarity = Number(await fhevm.userDecryptEuint(FhevmType.euint8, (await world.relics(relic)).rarity, waddr, bob));
    const base = [6, 18, 45, 120][rarity];
    expect(loot).to.be.within(Math.floor(base * 1.25), Math.floor((base + 15) * 1.25));
    const tre = await crews.treasuryOf(1);
    const tax = Math.floor(loot / 10);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, tre, caddr, alice))).to.eq(tax);
    await expect(fhevm.userDecryptEuint(FhevmType.euint64, tre, caddr, bob)).to.be.rejected;

    // the captain pays a member, capped at the treasury
    await expect(payout(bob, bob, 1)).to.be.revertedWithCustomError(crews, "NotCaptain");
    await expect(payout(alice, carol, 1)).to.be.revertedWithCustomError(crews, "NotCaptain");
    const before = await purse(bob);
    await payout(alice, bob, 1000);
    expect(await purse(bob)).to.eq(before + tax);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, await crews.treasuryOf(1), caddr, alice))).to.eq(0);

    // leaving: no more points or tax for the crew
    await (await crews.connect(bob).leaveCrew()).wait();
    expect(await crews.crewOf(bob.address)).to.eq(0);
    expect((await crews.crews(1)).members).to.eq(1);
  });

  async function payout(captain: HardhatEthersSigner, member: HardhatEthersSigner, n: number) {
    const e = await fhevm.createEncryptedInput(caddr, captain.address).add64(n).encrypt();
    return (await crews.connect(captain).payout(member.address, e.handles[0], e.inputProof)).wait();
  }

  // ---------------------------------------------------------------- auction
  async function bid(who: HardhatEthersSigner, id: bigint, n: number) {
    await (await token.connect(who).setOperator(aaddr, 2 ** 40)).wait();
    const e = await fhevm.createEncryptedInput(aaddr, who.address).add64(n).encrypt();
    await (await auction.connect(who).bid(id, e.handles[0], e.inputProof)).wait();
  }

  it("auction: sealed bids, only the winning seat is opened, price private, losers refunded", async function () {
    for (const p of [alice, bob, carol]) await (await token.connect(p).claimStarter()).wait();
    await (await world.connect(alice).claimDaily()).wait();
    const { relic } = await openCache(alice, 1);
    const sellerStart = await purse(alice);

    await expect(auction.connect(bob).list(relic, 600)).to.be.revertedWithCustomError(world, "NotYours");
    await expect(auction.connect(alice).list(relic, 10)).to.be.revertedWithCustomError(auction, "BadArg");
    await (await auction.connect(alice).list(relic, 600)).wait();
    const id = await auction.auctionCount() - 1n;
    expect((await world.relics(relic)).owner).to.eq(aaddr); // escrowed
    await expect(world.connect(alice).moveRelic(relic, alice.address)).to.be.revertedWithCustomError(world, "NotYours");

    await expect(bid(alice, id, 5)).to.be.revertedWithCustomError(auction, "BadArg"); // seller
    await bid(bob, id, 40);
    await bid(carol, id, 55);
    await expect(bid(bob, id, 90)).to.be.revertedWithCustomError(auction, "BadArg"); // one bid each
    expect(await purse(bob)).to.eq(60);
    expect(await purse(carol)).to.eq(45);
    // nobody can read the running maximum
    await expect(fhevm.publicDecrypt([await auction.bestSeatOf(id)])).to.be.rejected;

    await expect(auction.close(id)).to.be.revertedWithCustomError(auction, "WrongState");
    await later(601);
    await expect(bid(alice, id, 1)).to.be.reverted;
    await (await auction.connect(bob).close(id)).wait(); // anyone may close
    const seatH = await auction.bestSeatOf(id);
    const p = await fhevm.publicDecrypt([seatH]);
    const seat = Number(p.clearValues[seatH as `0x${string}`]);
    expect(seat).to.eq(1);
    await expect(auction.finalize(id, 0, p.decryptionProof)).to.be.reverted; // a forged seat fails the KMS check
    const tx = await (await auction.finalize(id, seat, p.decryptionProof)).wait();
    expect((await world.relics(relic)).owner).to.eq(carol.address);
    expect(await purse(carol)).to.eq(45);
    expect(await purse(bob)).to.eq(100); // refunded
    expect(await purse(alice)).to.eq(sellerStart + 55);
    // the price: buyer and seller can read it
    const ev = tx!.logs.map((l) => auction.interface.parseLog(l)).find((l) => l?.name === "Sold")!;
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, ev.args.price, aaddr, alice))).to.eq(55);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, ev.args.price, aaddr, carol))).to.eq(55);
    await expect(fhevm.userDecryptEuint(FhevmType.euint64, ev.args.price, aaddr, bob)).to.be.rejected;
    // the new owner holds the relic's secret
    const r = await world.relics(relic);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, r.rarity, waddr, carol))).to.be.within(0, 3);
    await expect(auction.finalize(id, seat, p.decryptionProof)).to.be.revertedWithCustomError(auction, "WrongState");
  });

  it("auction: a bluff above the purse becomes 0 and loses; an unsold relic goes home", async function () {
    await (await token.connect(bob).claimStarter()).wait();
    await (await token.connect(carol).claimStarter()).wait();
    await (await world.connect(alice).claimDaily()).wait();
    const { relic } = await openCache(alice, 3);
    await (await auction.connect(alice).list(relic, 120)).wait();
    const id = (await auction.auctionCount()) - 1n;
    await bid(bob, id, 500); // more than bob holds: transfers 0
    await bid(carol, id, 7);
    await later(121);
    await (await auction.close(id)).wait();
    const seatH = await auction.bestSeatOf(id);
    const p = await fhevm.publicDecrypt([seatH]);
    await (await auction.finalize(id, Number(p.clearValues[seatH as `0x${string}`]), p.decryptionProof)).wait();
    expect((await world.relics(relic)).owner).to.eq(carol.address);
    expect(await purse(bob)).to.eq(100);
    expect(await purse(carol)).to.eq(93);

    const { relic: r2 } = await openCache(alice, 4);
    await (await auction.connect(alice).list(r2, 120)).wait();
    await later(121);
    await (await auction.close((await auction.auctionCount()) - 1n)).wait();
    expect((await world.relics(r2)).owner).to.eq(alice.address);
  });
  it("fits the FHEVM HCU budget: deploy, caches, digs, guesses and a full 12-bid auction", async function () {
    const LIMIT = 20_000_000;
    const DEPTH = 5_000_000;
    const hcu = async (r: any, what: string) => {
      const info = fhevm.computeTransactionHCU(r);
      if (process.env.HCU) console.log(`      ${what}: ${info.globalHCU} HCU (depth ${info.maxHCUDepth}), gas ${r.gasUsed}`);
      expect(info.globalHCU).to.be.lessThan(LIMIT * 0.75);
      expect(info.maxHCUDepth).to.be.lessThan(DEPTH * 0.75);
    };
    // the deploy itself does no FHE work (Sepolia gas cap); wire() draws the first secrets
    await hcu(await world.deploymentTransaction()!.wait(), "deploy world");
    await hcu(wired, "wire (6 caches, hunt spot, Lock code)");
    await expect(world.wire(caddr, aaddr)).to.be.revertedWithCustomError(world, "NotOwner");
    await (await world.connect(alice).claimDaily()).wait();
    await (await crews.connect(alice).createCrew("HCU")).wait();
    await (await world.connect(alice).claimFight(await practiceWin(alice))).wait(); // alice's crew leads: bonus path
    await hcu(await (await world.connect(alice).openCache(0)).wait(), "openCache (bonus + tax)");
    const e = await fhevm.createEncryptedInput(waddr, alice.address).add8(3).add8(4).encrypt();
    await hcu(await (await world.connect(alice).dig(e.handles[0], e.handles[1], e.inputProof)).wait(), "dig");
    const g = await fhevm.createEncryptedInput(waddr, alice.address).add8(1).add8(2).add8(3).add8(4).encrypt();
    await hcu(await (await world.connect(alice).guess(g.handles[0], g.handles[1], g.handles[2], g.handles[3], g.inputProof)).wait(), "guess");

    const { relic } = await openCache(alice, 5);
    await (await auction.connect(alice).list(relic, 600)).wait();
    const id = (await auction.auctionCount()) - 1n;
    const bidders = (await ethers.getSigners()).slice(4, 16);
    for (const [i, b] of bidders.entries()) {
      await (await token.connect(b).claimStarter()).wait();
      await (await token.connect(b).setOperator(aaddr, 2 ** 40)).wait();
      const x = await fhevm.createEncryptedInput(aaddr, b.address).add64(10 + ((i * 7) % 12)).encrypt();
      const r = await (await auction.connect(b).bid(id, x.handles[0], x.inputProof)).wait();
      if (i === 11) await hcu(r, "bid (12th)");
    }
    await expect(bid(bob, id, 1)).to.be.revertedWithCustomError(auction, "Full");
    await later(601);
    await (await auction.close(id)).wait();
    const seatH = await auction.bestSeatOf(id);
    const p = await fhevm.publicDecrypt([seatH]);
    const seat = Number(p.clearValues[seatH as `0x${string}`]);
    expect(seat).to.eq(5); // bids 10,17,12,19,14,21,... : 21 at seat 5
    await hcu(await (await auction.finalize(id, seat, p.decryptionProof)).wait(), "finalize (12 bids)");
  });
});
