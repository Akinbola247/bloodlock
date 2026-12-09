# BLOODLOCK

**A 3D browser fighting game where every decisive moment is a sealed, encrypted mind game, settled on Zama FHEVM.
No wallet, no gas: players get an in-browser smart account (EIP-7702) and a relayer pays for every move.**

Zama Developer Program — Mainnet Season 5 · Confidential Gaming.

**▶ Play: https://bloodlock.vercel.app** (Sepolia · desktop Chrome/Edge/Firefox recommended)

```
zama/
├── contracts/   Hardhat + FHEVM — BloodlockCore/Ladder/Versus, BloodlockMoveLog, BloodlockAccount (7702), tests, deploy
└── web/         Vite + Three.js game client (training, solo ladder, online versus) + the gas relayer (web/relayer, web/api)
```

## The game

* **Brawl.** Real-time 3D fighting. Jab, cross, kick, uppercut and block. Each fighter also has **two powers**:

  | Fighter | Power 1 | Power 2 |
  |---|---|---|
  | Ironhand | fireball | rush |
  | Nyxa | glyph bolt | teleport |
  | Korran | hammer throw | quake stomp |
  | Harmattan | red lightning | dust devil |

  Punches, kicks and powers take Health.
* **Best of 3.** Rounds last 2 minutes. A round ends on a KO, or on time (more Health wins). A drawn round scores for nobody. The first fighter to win 2 rounds takes the match.
* **Secret Commit.** This replaces the old "Clash" break. Landing hits fills your meter. With a full meter, press `SPACE`:
  1. Time stops, and you seal a hidden style (`STRIKE` › `GRAB` › `EVADE` › `STRIKE`) plus a Rage bet (0–4).
  2. Your rival gets **6 seconds** to seal a counter.
  3. The winner deals `10 + 8 × bet`, or +50 % if they win with their sealed Hidden Style.
  4. If the defender reads the style correctly, the hit **reverses** onto the attacker.

  Each fighter gets **3 Commits per match**: they are the big, encrypted swings.
* **Solo Ladder.** 8 floors. Each floor is a best-of-3 against a smarter boss. One loss ends the run (permadeath).
* **Versus.** 1v1 online. Create a room, share the 5-letter code, fight. It runs peer-to-peer (WebRTC), with no game server.
* **Everything is on-chain.** Training, Practice and Ranked all run every Hidden Style, Commit, round and move through Sepolia, gas sponsored. Practice is unranked (`startPractice`, `createPvp(…, ranked = false)`): same FHE rules and reveal, but it never touches ladder progress, W/L or the leaderboard. Ranked counts.
* **Onboarding + Training.** A first-visit walkthrough creates your fighter account. Then a training room checks off every control, from walking to sealing a counter.

## Why it needs FHE

| Secret | Who must not see it | How |
|---|---|---|
| Your Commit style + Rage bet | opponent, operator, mempool watchers | `externalEuint8` input + proof, resolved with `FHE.rem/eq/select/min/mul` inside the contract |
| Your Rage pool | opponent | `euint8` with ACL only for its owner |
| Your Hidden Style | opponent, until the match ends | sealed at match start |
| The boss's moves | **everyone, including us** | `FHE.randEuint8()` on-chain encrypted randomness |

Only the **outcome and damage** of each Commit are made publicly decryptable (`FHE.makePubliclyDecryptable`).
Anyone can fetch them from the Zama relayer and submit them with the KMS signature (`FHE.checkSignatures`), so
results cannot be forged.

**When a match ends, every style, bet and Hidden Style becomes publicly decryptable.** The results screen decrypts the full Commit history (who committed, both styles, both bets, damage) so anyone can re-check fairness.

## On-chain, gasless, no wallet

* **Account abstraction (EIP-7702).**
  - The player's key lives in the browser. On first contact it signs a 7702 authorization that turns its own address into a `BloodlockAccount`.
  - From then on, every action is an EIP-712-signed `execute(calls, nonce, deadline, sig)` batch.
  - Because the code runs *as the player's address*, `msg.sender`, Zama input proofs and ACLs work unchanged.
* **Relayer** (`web/relayer/core.mjs`, served by `web/relayer/server.mjs` or the Vercel function `web/api/relay.mjs`). For each batch it:
  1. checks that the batch only calls BLOODLOCK contracts;
  2. verifies the authorization;
  3. simulates the batch and returns a readable error name if it would revert;
  4. rate-limits per account;
  5. sends the transactions one at a time from its own key.

  The relayer cannot act for a player, because the account contract checks the player's signature.
* **The brawl leaves a trail.** Every ~3 s the client posts the batch of moves (4 bytes per event) to
  `BloodlockMoveLog`. There the moves are hash-chained per player and match (`head = keccak(head, batch)`), at roughly 40 transactions per player per round.
* **Live feed.** The HUD shows a live feed of every transaction: signing → relayed → mined.

## Deployed (Sepolia)

| Contract | Address |
|---|---|
| `BloodlockLadder` — solo run vs FHE-random bosses | [`0x49F27ad34852d6c747b2075CdC77AfAfc496b0E8`](https://sepolia.etherscan.io/address/0x49F27ad34852d6c747b2075CdC77AfAfc496b0E8) |
| `BloodlockVersus` — 1v1 duels | [`0x29945e362f42723D6668a3E2DB67F8a44C555A25`](https://sepolia.etherscan.io/address/0x29945e362f42723D6668a3E2DB67F8a44C555A25) |
| `BloodlockRules` — every FHE computation (shared library) | [`0x7D9b9b5AA69CE7072479e70d7e678304A9285F92`](https://sepolia.etherscan.io/address/0x7D9b9b5AA69CE7072479e70d7e678304A9285F92) |
| `BloodlockMoveLog` — hash-chained brawl moves | [`0xe7F96F453eE1103CE9120A639B2ED29139F8C3C8`](https://sepolia.etherscan.io/address/0xe7F96F453eE1103CE9120A639B2ED29139F8C3C8) |
| `BloodlockAccount` — EIP-7702 delegate for gasless play | [`0xB911f6524D9a31E81d1ae295010dbdA601A325e5`](https://sepolia.etherscan.io/address/0xB911f6524D9a31E81d1ae295010dbdA601A325e5) |

Ladder and Versus inherit `BloodlockCore` and DELEGATECALL into the `BloodlockRules` library, which holds every
FHE operation once. Sepolia charges ~1,870 gas per byte of deployed code with a 16.7M gas cap per transaction, so
this split keeps every contract between 1 and 6.6 KB.

## Run it

```bash
# contracts
cd contracts && npm install && npx hardhat test          # 15 tests on the FHEVM mock (incl. the gasless 7702 flow)
npx hardhat vars set MNEMONIC                            # deployer with Sepolia ETH
npx hardhat deploy --network sepolia                     # writes web/src/chain/deployment.json + ABIs

# relayer (pays gas for players; fund its address with a little Sepolia ETH)
cd ../web && echo "RELAYER_PRIVATE_KEY=0x…" > relayer/.env   # git-ignored
npm run relayer                                          # http://localhost:8787/api/relay

# game
npm install && npm run dev                               # http://localhost:5173 (proxies /api to the relayer)
```

On Vercel, set `RELAYER_PRIVATE_KEY` (and optionally `SEPOLIA_RPC_URL`) as environment variables. `/api/relay` is then served by `web/api/relay.mjs`.

**Controls.**

| Key | Action |
|---|---|
| `A` / `D` | move |
| `S` | block |
| `J` | jab |
| `K` | cross |
| `L` | kick |
| `U` | uppercut |
| `I` / `O` | powers |
| `SPACE` | Secret Commit (full meter) |

In the Commit panel, use a click or `1` / `2` / `3` for the style, `↑` / `↓` for the bet, and `Enter` to seal. Phones get touch controls.

## Credits

3D fighters generated with Meshy (free plan, **CC BY 4.0**), rigged and animated with our own Blender pipeline.
