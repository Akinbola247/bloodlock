import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { BloodlockLadder, BloodlockLobby, BloodlockVault, BloodlockVersus, BloodToken } from "../types";

const STRIKE = 0;

describe("BLOODLOCK economy (cBLOOD ERC-7984 + vault + lobby)", function () {
  let ladder: BloodlockLadder;
  let versus: BloodlockVersus;
  let token: BloodToken;
  let vault: BloodlockVault;
  let lobby: BloodlockLobby;
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;
  let taddr: string, vaddr: string;

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const rules = await (await ethers.getContractFactory("BloodlockRules")).deploy();
    const libraries = { BloodlockRules: await rules.getAddress() };
    versus = (await (await ethers.getContractFactory("BloodlockVersus", { libraries })).deploy()) as unknown as BloodlockVersus;
    ladder = (await (await ethers.getContractFactory("BloodlockLadder", { libraries })).deploy()) as unknown as BloodlockLadder;
    token = (await (await ethers.getContractFactory("BloodToken")).deploy()) as unknown as BloodToken;
    taddr = await token.getAddress();
    vault = (await (
      await ethers.getContractFactory("BloodlockVault")
    ).deploy(taddr, await ladder.getAddress(), await versus.getAddress())) as unknown as BloodlockVault;
    vaddr = await vault.getAddress();
    await (await token.setMinter(vaddr, true)).wait();
    lobby = (await (await ethers.getContractFactory("BloodlockLobby")).deploy()) as unknown as BloodlockLobby;
  });

  // ---------------------------------------------------------------- helpers
  const balance = async (who: HardhatEthersSigner) =>
    Number(await fhevm.userDecryptEuint(FhevmType.euint64, await token.confidentialBalanceOf(who.address), taddr, who));
  async function style(who: HardhatEthersSigner, to: string) {
    return fhevm.createEncryptedInput(to, who.address).add8(STRIKE).encrypt();
  }
  async function rankedLadderWin(who: HardhatEthersSigner) {
    const s = await style(who, await ladder.getAddress());
    await (await ladder.connect(who).startLadder(0, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    await (await ladder.connect(who).reportRound(id, 1)).wait();
    await (await ladder.connect(who).reportRound(id, 1)).wait();
    return id;
  }
  async function duel(ranked = true) {
    const s1 = await style(alice, await versus.getAddress());
    await (await versus.connect(alice).createPvp(0, ranked, s1.handles[0], s1.inputProof)).wait();
    const id = await versus.matchCount();
    const s2 = await style(bob, await versus.getAddress());
    await (await versus.connect(bob).joinPvp(id, 1, s2.handles[0], s2.inputProof)).wait();
    return id;
  }
  async function bothReport(id: bigint, r: number) {
    await (await versus.connect(alice).reportRound(id, r)).wait();
    await (await versus.connect(bob).reportRound(id, r)).wait();
  }
  async function stake(who: HardhatEthersSigner, id: bigint, amount: number) {
    await (await token.connect(who).setOperator(vaddr, 2 ** 40)).wait();
    const e = await fhevm.createEncryptedInput(vaddr, who.address).add64(amount).encrypt();
    await (await vault.connect(who).stake(id, e.handles[0], e.inputProof)).wait();
  }

  // ---------------------------------------------------------------- token
  it("cBLOOD starter purse: 100 once, and only the holder can decrypt the balance", async function () {
    await (await token.connect(alice).claimStarter()).wait();
    expect(await balance(alice)).to.eq(100);
    await expect(token.connect(alice).claimStarter()).to.be.revertedWithCustomError(token, "AlreadyClaimed");
    // bob cannot read alice's balance
    const h = await token.confidentialBalanceOf(alice.address);
    await expect(fhevm.userDecryptEuint(FhevmType.euint64, h, taddr, bob)).to.be.rejected;
    // only the vault mints
    await expect(token.connect(alice).mint(alice.address, h)).to.be.revertedWithCustomError(token, "NotMinter");
  });

  // ---------------------------------------------------------------- rewards
  it("pays a Ranked ladder win: public base + encrypted random bonus, once, winner only", async function () {
    const id = await rankedLadderWin(alice);
    await expect(vault.connect(bob).claimReward(false, id)).to.be.revertedWithCustomError(vault, "NoReward");
    const rc = await (await vault.connect(alice).claimReward(false, id)).wait();
    const ev = rc!.logs.map((l) => vault.interface.parseLog(l)).find((e) => e?.name === "Rewarded")!;
    expect(ev.args.base).to.eq(10n); // floor 0
    const got = Number(await fhevm.userDecryptEuint(FhevmType.euint64, ev.args.amount, vaddr, alice));
    expect(got).to.be.within(10, 25);
    expect(await balance(alice)).to.eq(got);
    await expect(vault.connect(alice).claimReward(false, id)).to.be.revertedWithCustomError(vault, "AlreadyDone");
  });

  it("pays nothing for Practice matches", async function () {
    const s = await style(alice, await ladder.getAddress());
    await (await ladder.connect(alice).startPractice(0, 3, s.handles[0], s.inputProof)).wait();
    const id = await ladder.matchCount();
    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    await (await ladder.connect(alice).reportRound(id, 1)).wait();
    await expect(vault.connect(alice).claimReward(false, id)).to.be.revertedWithCustomError(vault, "NoReward");
  });

  // ---------------------------------------------------------------- sealed wagers
  it("sealed wager: the winner takes twice the smaller stake, the unmatched excess goes home", async function () {
    await (await token.connect(alice).claimStarter()).wait();
    await (await token.connect(bob).claimStarter()).wait();
    const id = await duel();
    await stake(alice, id, 40);
    await stake(bob, id, 25); // bob's stake is hidden from alice and vice versa
    // stakes are private: each player can read only their own
    const [hA] = await vault.stakeOf(id, 0);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, hA, vaddr, alice))).to.eq(40);
    await expect(fhevm.userDecryptEuint(FhevmType.euint64, hA, vaddr, bob)).to.be.rejected;
    await expect(vault.settle(id)).to.be.revertedWithCustomError(vault, "WrongStatus");

    await bothReport(id, 1);
    await bothReport(id, 1); // alice wins 2-0
    const rc = await (await vault.connect(carol).settle(id)).wait(); // anyone can settle
    const ev = rc!.logs.map((l) => vault.interface.parseLog(l)).find((e) => e?.name === "Settled")!;
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, ev.args.pot, vaddr, bob))).to.eq(50);
    expect(await balance(alice)).to.eq(125); // 100 - 40 + 40 + 25
    expect(await balance(bob)).to.eq(75); // 100 - 25
    await expect(vault.settle(id)).to.be.revertedWithCustomError(vault, "AlreadyDone");
  });

  it("a bluff stake beyond your balance moves nothing; a cancelled lobby refunds", async function () {
    await (await token.connect(alice).claimStarter()).wait();
    const s1 = await style(alice, await versus.getAddress());
    await (await versus.connect(alice).createPvp(0, true, s1.handles[0], s1.inputProof)).wait();
    const id = await versus.matchCount();
    await stake(alice, id, 30);
    expect(await balance(alice)).to.eq(70);
    await (await versus.connect(alice).cancelPvp(id)).wait();
    await (await vault.settle(id)).wait();
    expect(await balance(alice)).to.eq(100);

    // bob holds 100: his 500 stake silently becomes 0 (a bluff costs nothing and reveals nothing)
    await (await token.connect(bob).claimStarter()).wait();
    const id2 = await duel();
    await stake(bob, id2, 500);
    const [hB] = await vault.stakeOf(id2, 1);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint64, hB, vaddr, bob))).to.eq(0);
    expect(await balance(bob)).to.eq(100);
    await stake(alice, id2, 20);
    await bothReport(id2, 2);
    await bothReport(id2, 2); // bob wins, but matched nothing
    await (await vault.settle(id2)).wait();
    expect(await balance(alice)).to.eq(100);
    expect(await balance(bob)).to.eq(100);
  });

  it("only the two fighters can stake, once each", async function () {
    const id = await duel();
    await (await token.connect(carol).claimStarter()).wait();
    await expect(stake(carol, id, 5)).to.be.revertedWithCustomError(vault, "NotYourMatch");
    await (await token.connect(alice).claimStarter()).wait();
    await stake(alice, id, 5);
    await expect(stake(alice, id, 5)).to.be.revertedWithCustomError(vault, "AlreadyDone");
  });

  // ---------------------------------------------------------------- lobby
  it("lobby: names, presence and challenges are on-chain", async function () {
    await (await lobby.connect(alice).setName("LAGOS_ANVIL")).wait();
    await expect(lobby.connect(alice).setName("")).to.be.revertedWithCustomError(lobby, "BadName");
    await expect(lobby.connect(alice).challenge(bob.address, "0x4142434445", true, true))
      .to.emit(lobby, "Challenged")
      .withArgs(alice.address, bob.address, "0x4142434445", true, true);
    await expect(lobby.connect(alice).challenge(alice.address, "0x4142434445", true, false)).to.be.revertedWithCustomError(lobby, "BadTarget");
    await expect(lobby.connect(bob).answer(alice.address, true)).to.emit(lobby, "Answered").withArgs(alice.address, bob.address, true);
    const [n, seen] = await lobby.profiles([alice.address, bob.address, carol.address]);
    expect(n[0]).to.eq("LAGOS_ANVIL");
    expect(seen[1]).to.be.gt(0n);
    expect(seen[2]).to.eq(0n);
  });
});
