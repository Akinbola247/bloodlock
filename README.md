# BLOODLOCK

**A 3D browser fighting game where every decisive moment is a sealed, encrypted mind game, settled on Zama FHEVM.
No wallet, no gas: players get an in-browser smart account (EIP-7702) and a relayer pays for every move.**

Zama Developer Program — Mainnet Season 5 · Confidential Gaming.

**Play: https://bloodlock.vercel.app** (Sepolia testnet · desktop Chrome/Edge/Firefox, or a phone in landscape)

> **Disclaimer.** This project is not audited, endorsed or operated by Zama. Use at your own risk. It runs on the
> Sepolia testnet only; cBLOOD has no monetary value.

```
zama/
├── contracts/   Hardhat + FHEVM — BloodlockCore/Ladder/Versus, BloodlockMoveLog, BloodlockAccount (7702),
│                BloodToken (ERC-7984 cBLOOD), BloodlockVault (rewards + sealed wagers), BloodlockLobby, tests, deploy
└── web/         Vite + Three.js game client (training, solo ladder, online versus) + the gas relayer (web/relayer, web/api)
```

## The game

* **Brawl.** Real-time 3D fighting. Every fighter has the same core move list: jab, cross, roundhouse kick,
  rising uppercut, low sweep, block, jump, **front flip**, **back flip** and a flying kick from the air. Ground
  strikes pass under a jump, the sweep whiffs on one, and the uppercut is the anti-air. Each fighter also has **two powers**:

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
* **Versus.** 1v1 online. Create a room and share the 5-letter code or the invite link, or **challenge a player
  straight from the leaderboard**: one tap sends the challenge on-chain (`BloodlockLobby`), with no code to pass
  around. It waits in the rival's inbox for up to a day, so they get it the next time they open the game, even if they
  were offline. The **CHALLENGES** screen lists incoming and sent challenges (accept, decline, enter the room, cancel).
  Both players get an alert: "you have been challenged", then "they accepted". Whoever reaches the room first opens
  it and the other joins, in either order. The fight itself runs peer-to-peer (WebRTC), with no game server.
* **cBLOOD, a confidential token (ERC-7984).** Every fighter gets a starter purse of 100. A Ranked win pays a base
  reward plus a bonus rolled with on-chain encrypted randomness. In Versus you can put up a **sealed wager**: each
  player stakes an encrypted amount, neither ever learns the other's stake, and the winner takes twice the smaller one.
  Balances are encrypted on-chain; only the owner can decrypt theirs (tap the purse in the top bar).
* **AFTER DARK, the story district.** Walk the Rust Market at night as your fighter (keyboard, pad or touch stick).
  Five keys a day, two more per street fight you win; a key opens a **sealed cache**, buys a **dig** in the treasure
  hunt or a **guess** at the Lock. Every secret in the street is encrypted:
  - *Sealed caches*: six crates whose tier (common → legendary) and cBLOOD were drawn with FHE randomness. Nobody can tell
    the legendary crate from a common one, so there is nothing to snipe. The opener alone decrypts the loot and gets a
    **relic** with an encrypted rarity.
  - *The hunt*: a treasure on a hidden cell of the 16 × 8 road. Your dig position goes in encrypted; the contract answers
    COLD / WARM / HOT / FOUND to you alone (Manhattan distance under FHE). Nobody can follow your search.
  - *Crack the Lock*: a 4-digit code drawn under FHE. Guesses are encrypted (no copying from the mempool) and only you learn
    how many digits sit in place. Each guess grows the pot; a proven crack takes it and opens the old code to everyone.
  - *Crews*: street-fight wins score weekly points; the leading crew loots +25 %. 10 % of every member's loot goes to an
    **encrypted crew treasury** only the captain can read or pay out.
  - *The night auction*: relics sell by **sealed bid** in cBLOOD. The running maximum is kept with `FHE.gt/select`; at
    the close only the winning seat is opened (KMS proof), the price stays between buyer and seller, losers are refunded.
* **Everything is on-chain.** Training, Practice and Ranked all run every Hidden Style, Commit, round and move through Sepolia, gas sponsored. Practice is unranked (`startPractice`, `createPvp(…, ranked = false)`): same FHE rules and reveal, but it never touches ladder progress, W/L or the leaderboard. Ranked counts.
* **Two arenas.** *The Pit*, a ruined sanctum on a lava lake, and *Rust Market*, a Lagos night market after the
  rain: wet asphalt, rusted roofs, a danfo, string lights, neon, drizzle. Ladder floors alternate between them, and a
  duel picks one from its room code. Both are fully procedural (no image downloads).
* **Finishers.** The match-winning KO plays a short directed camera sequence, one per fighter (LAST STOP, SEALED SHUT,
  ERUPTION, DRY SEASON).
* **Onboarding + Training.** A first-visit walkthrough creates your fighter account. Then a training room checks off every control, from walking to sealing a counter.

## Zama FHEVM integration

Every Secret Commit, Rage pool, Hidden Style and boss decision is an encrypted FHEVM value that the contracts compute on. No plaintext copy ever exists on-chain. This holds in **every mode**: Training, Practice and Ranked all use the same contracts and the same encrypted path.

### What stays secret, and from whom

| Secret | Who must not see it | How |
|---|---|---|
| Your Commit style + Rage bet | opponent, operator, mempool watchers | `externalEuint8` + input proof, resolved inside the contract with `FHE.rem/sub/add/eq/select/min/mul/div` |
| Your Rage pool | opponent | `euint8` whose ACL allows only the contract and its owner |
| Your Hidden Style | opponent, until the match ends | encrypted at match start, owner-only ACL |
| The boss's style, moves and bets | **everyone, including us** | `FHE.randEuint8()`: on-chain encrypted randomness |
| Who won a Commit, and the damage | nobody (public) | the only values made publicly decryptable during a match, and verified with KMS signatures |
| Your cBLOOD balance | everyone but you | ERC-7984 `euint64` balance; the game shows it through **user decryption** (EIP-712 signed request, `userDecrypt`) |
| Your Ranked loot roll | everyone, until it is in your balance | `base + FHE.randEuint64(16)`, minted straight into your encrypted balance |
| Your Versus wager | your rival, and everyone else | `externalEuint64` stake + input proof; the vault settles with `FHE.min`, `FHE.add`, `FHE.sub` on ciphertexts |
| What is inside each sealed cache | **everyone**, until its opener decrypts their own loot | tier from `FHE.randEuint8()` thresholds, amount `base + FHE.randEuint64(16)`; ACL granted to the opener only |
| Where the treasure is, and where you dug | everyone (the spot), everyone but you (your digs) | spot from `FHE.randEuint8(16/8)`; digs are `externalEuint8` coordinates; heat = `FHE.select` on the encrypted distance |
| The Lock code, and every guess | everyone, until a proven crack opens the old code | digits from `FHE.randEuint8(8)`; guesses `externalEuint8`; hits = sum of `FHE.eq` |
| A relic's rarity | everyone but its owner (and whoever they show it to) | `euint8`; `showRelic` grants one buyer, `revealRelic` makes it public |
| A crew's treasury | rival crews, the members | `euint64`, ACL for the captain; payouts are encrypted and capped with `FHE.min` |
| Every auction bid, and the price | everyone; the price only to buyer and seller | escrowed `confidentialTransferFrom`, running max with `FHE.gt/select`; only the winning seat is publicly decrypted |

### Packages

| Package | Version | Used for |
|---|---|---|
| `@fhevm/solidity` | ^0.11.1 | `FHE` library, `euint8` / `euint64` / `ebool` / `externalEuint8` / `externalEuint64`, `ZamaEthereumConfig` |
| `@openzeppelin/confidential-contracts` | 0.5.3 | `ERC7984` confidential fungible token (cBLOOD) |
| `@zama-fhe/relayer-sdk` | 0.4.1 | browser encryption, public decryption, KMS proofs (self-hosted UMD + wasm) |
| `@fhevm/hardhat-plugin` | ^0.4.2 | FHEVM mock for the test suite (`fhevm.createEncryptedInput`, `publicDecrypt`, `userDecryptEuint`) |
| `@fhevm/mock-utils` | ^0.4.2 | mock coprocessor / KMS behind the plugin |

### Contracts

**Network config.** `BloodlockCore` inherits `ZamaEthereumConfig`, so the Sepolia FHEVM executor, ACL, KMS verifier and input verifier addresses come from Zama's own config. `BloodlockLadder` and `BloodlockVersus` both inherit it.

**One FHE library: `BloodlockRules`.** Every FHE operation lives in one external library, `contracts/contracts/BloodlockRules.sol`. Ladder and Versus reach it by `DELEGATECALL`, so the code runs *in the game contract's context*:
- `FHE.allowThis`, input proofs and the Zama config behave exactly as if the code were inline.
- Each distinct FHE operation is compiled once instead of twice. This matters because Sepolia charges ~1,870 gas per deployed byte and caps a transaction at 16.7M gas.

| Function | When it runs | FHE it uses |
|---|---|---|
| `initPlayer(side, fighter, hp, style, proof)` | `startLadder`, `startPractice`, `createPvp`, `joinPvp` | `FHE.fromExternal(style, proof)` checks the input proof (the ciphertext was encrypted *for this contract and this sender*). `_clean` turns any out-of-range style into STRIKE: `FHE.select(FHE.le(v, 2), v, 0)`. Rage starts as `FHE.asEuint8(4)`. |
| `initBoss(side, fighter, hp)` | every Ladder / Practice / Training floor | Boss Hidden Style = `FHE.rem(FHE.randEuint8(), 3)`. Nobody knows it, including the deployer. |
| `sealMove(side, move, bet, proof)` | `sealClash`: the attacker seals a style, the defender a counter | Move and bet come from **one** input proof via `FHE.fromExternal`. The bet is clamped to `FHE.min(bet, 4)`, then to `FHE.min(bet, rage)`, so you cannot bet Rage you do not have and nobody learns how much you have. |
| `sealBoss(boss)` | right after the player seals (Ladder `_afterSeal`) | Boss move = `FHE.rem(FHE.randEuint8(), 3)`. Boss bet = `FHE.min(FHE.rem(FHE.randEuint8(), 5), boss.rage)`. Fresh randomness every Commit. |
| `resolve(a, b)` | once both sides have sealed (`_seal`) | See [Resolving a Commit](#resolving-a-commit) below. |
| `checkResult(outcome, dmg, clearOutcome, clearDamage, proof)` | `resolveClash` | `FHE.checkSignatures([outcome, dmg], abi.encode(clearOutcome, clearDamage), proof)`. The call reverts unless the Zama KMS signed exactly these clear values for exactly these handles. |
| `reveal(log, a, b)` | match end (`_finish`: KO, rounds, forfeit or timeout) | `FHE.makePubliclyDecryptable` on every sealed move and bet in the Commit log, and on both Hidden Styles (`FHE.isInitialized` guard). |

#### Resolving a Commit

`resolve(a, b)` computes the outcome, the damage and both new Rage pools, all on ciphertexts:

- **Outcome.** `outcome = FHE.rem(FHE.sub(FHE.add(a.move, 3), b.move), 3)`, where 0 = draw, 1 = side 1 wins and 2 = side 0 wins. This is the STRIKE › GRAB › EVADE › STRIKE cycle as modular arithmetic.
- **Base damage.** `10 + 8 × winner's bet`, through `FHE.eq`, `FHE.select`, `FHE.mul` and `FHE.add`.
- **Hidden Style bonus.** If the winner won with their own Hidden Style (`FHE.eq(move, style)`), they deal +50 % (`FHE.div(dmg, 2)`).
- **Draw.** A draw deals 0 (`FHE.select`).
- **Rage.** Each side's new Rage is `min(rage − bet + (won ? 2 : 1), 8)`. It is re-allowed to its owner only.
- **Publishing.** Only `outcome` and `dmg` get `FHE.makePubliclyDecryptable`.

**Access control (ACL).** Every stored handle gets `FHE.allowThis` so later transactions can keep computing on it:
- **Rage and Hidden Style:** `FHE.allow(handle, player)`. Only the owner can user-decrypt them; the test suite checks that the opponent's `userDecrypt` of your Rage is rejected.
- **Sealed move and bet:** allowed to their sender only.
- **Boss values:** allowed to the contract only. There is no address that could ever decrypt them before the reveal.

**Contract surface that takes encrypted input.**
- `startLadder(fighter, style, proof)` and `startPractice(fighter, floor, style, proof)` on `BloodlockLadder`.
- `createPvp(fighter, ranked, style, proof)` and `joinPvp(id, fighter, style, proof)` on `BloodlockVersus`.
- `sealClash(id, attacker, encMove, encBet, proof)` on both.

`resolveClash(id, outcome, damage, decryptionProof)` takes the KMS-signed clear result. Events carry the handles (`ClashSealed(…, outcomeHandle, damageHandle)`) and the verified values (`ClashResolved(…, outcome, damage)`).

### The confidential economy: cBLOOD (ERC-7984), the vault and the lobby

**`BloodToken`** is an `ERC7984` from OpenZeppelin's confidential-contracts (`cBLOOD`, 0 decimals). Balances and
transfer amounts are `euint64`. `claimStarter()` mints 100 once per address. `mint(to, amount)` is restricted to
minters (the vault) and checks `FHE.isAllowed` on the amount it is given.

**`BloodlockVault`** reads match results straight from `BloodlockLadder` / `BloodlockVersus`, so it pays out only for
results the game contracts recorded (and those only count after KMS verification):
- `claimReward(isVersus, matchId)`: a finished, **Ranked** match, claimed once by its winner. The amount is
  `base + FHE.randEuint64(16)`, where base is `10 + 10 × floor` on the ladder and 30 in Versus. The bonus is
  encrypted randomness: nobody can see or game the roll, and the `Rewarded` event carries only the handle.
- `stake(matchId, encAmount, proof)`: each fighter of a Versus match may stake once, while it is waiting or active.
  The amount is an `externalEuint64` with an input proof. The vault pulls it with `confidentialTransferFrom` (the
  player first makes the vault an ERC-7984 operator, in the same gasless batch) and keeps the amount it actually got,
  so staking more than you hold moves 0 and reveals nothing.
- `settle(matchId)`: once the match is final. A draw, a cancelled match, or a stake from one side only is refunded.
  Otherwise, with `m = FHE.min(stakeA, stakeB)`, the winner receives their own stake + `m` and the loser gets back
  their stake − `m`. The pot (`2m`) is allowed to both players, so each can decrypt it; neither stake is ever public.

**`BloodlockLobby`** is plain (no FHE): names, presence pings and challenges as events
(`Challenged(from, to, room, ranked, wager)`, `Answered`). The leaderboard lists named players and shows who is online.

**User decryption in the browser.** The purse calls `generateKeypair`, `createEIP712`, signs the request with the
in-browser key, and calls `userDecrypt`. Wager pots and loot rolls are decrypted the same way.

### AFTER DARK: BloodlockWorld, BloodlockCrews, BloodlockAuction

**`BloodlockWorld`** (FHE work in the `WorldRules` / `WorldSeal` libraries, DELEGATECALL):
- `claimDaily()` (5 keys / 20 h) and `claimFight(matchId)`: a street fight is a Practice `BloodlockLadder` match against
  the challenger; the World reads the finished match (`status == DONE`, `winner == msg.sender`), pays 2 keys once per
  match (6 a day) and scores a crew point.
- `openCache(slot)`: mints the sealed amount (plus the +25 % turf bonus, minus the 10 % crew tax) into the opener's
  encrypted cBLOOD balance, creates a relic carrying the crate's encrypted tier, and reseals the crate with a new draw.
- `dig(x, y, proof)` → `heat` (0 cold, 1 warm ≤ 5, 2 hot ≤ 2, 3 found), decryptable by the digger only.
- `guess(a, b, c, d, proof)` → `hits` (digits in place), decryptable by the guesser only; the pot grows 10 per guess.
- **Claims are proven, not trusted.** `askClaim(lock)` makes the player's own FOUND / CRACKED flag publicly decryptable
  and emits its handle; the client fetches the KMS-signed decryption from the Zama relayer and calls
  `claimHunt(true, proof)` / `claimLock(true, proof)`, which `FHE.checkSignatures` before paying. A cracked Lock emits the
  old code's handles, now public, so anyone can check the winning guess.
- Relics: `revealRelic`, `showRelic(id, to)` (one buyer may decrypt), `moveRelic`, and `escrow` for the auction.

**`BloodlockCrews`**: `createCrew` / `joinCrew` / `leaveCrew`, weekly points and leader, `bonusFor(player)` (read by the
World), an encrypted treasury credited by the World and paid out by the captain with an encrypted, capped amount.

**`BloodlockAuction`**: `list(relic, duration)` escrows the relic; `bid(id, encAmount, proof)` pulls the encrypted bid
(operator approval in the same gasless batch) and updates `best` / `bestSeat` under FHE; `close(id)` opens only
`bestSeat`; `finalize(id, seat, proof)` checks the KMS signature, hands over the relic, pays the seller and refunds
every other bid. Max 12 bids per lot (FHEVM HCU budget: a full 12-bid settle uses 7.0M of the 20M HCU per transaction).

### Client (browser)

**Loading the SDK** (`web/src/chain/fhe.ts`, `web/public/fhe-worker.js`).
- The Zama relayer SDK is **self-hosted** under `web/public/relayer-sdk/`: the UMD bundle, `tfhe_bg.wasm`, `kms_lib_bg.wasm` and the worker helpers.
- It runs inside a **Web Worker**, so encrypting a Commit never freezes the 60 fps fight (measured: no frame over 17 ms during a seal).
- It is loaded lazily and **prewarmed** as soon as the player's account exists, so the first Commit doesn't wait for the ~6 MB download.
- `initSDK({ tfheParams, kmsParams, thread })` gets explicit wasm URLs, because the bundle otherwise looks for them at the site root.
- **Threads** are enabled only when the page is `crossOriginIsolated`. Both the Vite dev server and `vercel.json` send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`, so production runs threaded TFHE.
- The instance is `createInstance({ ...SepoliaConfig, network })`.

**Encrypting** (`ChainBackend.enc`, `web/src/chain/backend.ts`).
- The client calls `createEncryptedInput(contractAddress, playerAddress)`, then `.add8(v)` per value, then `.encrypt()`. This produces the handles and one input proof bound to the contract and the player's address.
- It is used for the Hidden Style (one value) and for every Commit (move + bet, two values, one proof).

**EIP-7702 keeps input proofs valid.** The player's own address is delegated to `BloodlockAccount`, so `msg.sender` inside `sealClash` is the player even though the relayer pays the gas. The proof's `userAddress` therefore matches, and ACL grants land on the player.

**Public decryption + KMS proof.**
- After the second seal, the client reads `pendingOutcome` and `pendingDamage` from `matches(id)` and calls `publicDecrypt([outcome, damage])`.
- The game shows the result at once. Then `resolveClash(id, outcome, damage, decryptionProof)` is posted in the background, and the contract verifies the KMS signatures.
- If a reload interrupts this step, `settlePending()` finishes it on the next visit.

**Reveal.** On the results screen, `revealHistory()` reads every `clashLog` entry. It decrypts all moves and bets of the match in **one** `publicDecrypt` call and shows who committed, both styles, both bets and the damage.

### The life of one Secret Commit

1. The attacker presses `SPACE`, picks a style and a bet, and the browser encrypts both (`add8`, `add8`, `encrypt`). No plaintext leaves the device.
2. `sealClash` is sent gasless through the relayer.
   - `FHE.fromExternal` checks the proof, `FHE.min` clamps the bet to the attacker's private Rage, and the ACL is set.
   - In the Ladder, the boss seals right away with `FHE.randEuint8`.
3. In Versus, the defender gets 6 s and does the same. The second seal runs `resolve` and leaves only the outcome and damage publicly decryptable.
4. A client fetches the clear values + KMS proof from the Zama relayer (`publicDecrypt`). Anyone could do this, not only the players.
5. `resolveClash` checks the proof (`FHE.checkSignatures`) and stores the verified result. The match continues.
6. At match end, `reveal` opens every move, bet and Hidden Style for public decryption.

### How to verify a match yourself

1. Find the match on Etherscan (`BloodlockLadder` / `BloodlockVersus` above). Its `ClashSealed` events give the outcome and damage handles, and `ClashResolved` gives the values that passed `FHE.checkSignatures`.
2. Read `clashLog(matchId, i)` for each Commit's move and bet handles, and `sides(matchId, 0|1).style` for the Hidden Styles.
3. After the match has finished, call `publicDecrypt` on those handles with the Zama relayer SDK (Sepolia config).
4. Re-run the rules on the clear values. The rules are mirrored in plaintext in `web/src/chain/rules.ts`. The outcome and damage must match what the contract recorded.

**Leaderboards and ladder floors count only Ranked matches**, and only results that passed KMS verification.

### Tests on the FHEVM mock

`contracts/test/Bloodlock.ts` (17), `contracts/test/Economy.ts` (7) and `contracts/test/World.ts` (8): 32 tests, all passing. They run the real contracts on the `@fhevm/hardhat-plugin` mock and cover:
- the full STRIKE/GRAB/EVADE matrix under encryption;
- bet scaling and the Hidden Style bonus;
- reversal onto the attacker;
- bets clamped to private Rage, and Rage not decryptable by the opponent;
- out-of-range moves turned into STRIKE;
- exactly 3 Commits per fighter;
- a **forged decryption result being rejected** by `checkSignatures`;
- sealed moves staying undecryptable until match end, then the full reveal;
- a Ladder floor against an FHE-random boss;
- Practice matches that never touch rankings;
- the gasless EIP-7702 flow, end to end;
- cBLOOD: the starter purse decrypts only for its owner, a Ranked ladder win pays `base + roll`, Practice pays nothing;
- sealed wagers: the winner gets `2 × min`, the loser keeps the rest; a one-sided stake and a cancelled match refund;
  only the two fighters can stake, once each;
- the lobby: names, challenges, answers;
- AFTER DARK: keys (daily, street-fight wins once per match, cap), sealed caches (loot and rarity readable by the opener
  only), the hunt and the Lock with KMS-proven claims (a cold player's proof says `false` and is refused), crews (points,
  turf bonus, captain-only treasury, capped payout), sealed-bid auctions (forged seat rejected, losers refunded, a bluff
  bid becomes 0, unsold relics go home), and an HCU budget check on every FHE-heavy call.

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
| `BloodToken` — cBLOOD, ERC-7984 confidential token | [`0xA52bf97dc7c756dfF33159A10E87Fc1F84cb0bb3`](https://sepolia.etherscan.io/address/0xA52bf97dc7c756dfF33159A10E87Fc1F84cb0bb3) |
| `BloodlockVault` — encrypted rewards + sealed wagers | [`0x015Fc1C241Dbfc6F330ab65Eb657b70CD749182a`](https://sepolia.etherscan.io/address/0x015Fc1C241Dbfc6F330ab65Eb657b70CD749182a) |
| `BloodlockLobby` — names, presence, challenges | [`0xddF4Abf47c29C3E1d829Cc3D37121B0532Ad39f3`](https://sepolia.etherscan.io/address/0xddF4Abf47c29C3E1d829Cc3D37121B0532Ad39f3) |
| `BloodlockWorld` — AFTER DARK: keys, sealed caches, hunt, Lock, relics | [`0xd40FC9b558CB019595095aD300a569DF0DF8CEeD`](https://sepolia.etherscan.io/address/0xd40FC9b558CB019595095aD300a569DF0DF8CEeD) |
| `WorldRules` / `WorldSeal` — the district's FHE libraries | [`0xB498a96F02f9Ec1df55E51b7470beBEd8977E1E4`](https://sepolia.etherscan.io/address/0xB498a96F02f9Ec1df55E51b7470beBEd8977E1E4) / [`0xBc498059C932dFF0Fec2a6C6fFab7A1C3084dAc6`](https://sepolia.etherscan.io/address/0xBc498059C932dFF0Fec2a6C6fFab7A1C3084dAc6) |
| `BloodlockCrews` — crews, turf, encrypted treasuries | [`0xd16AF9189eDd090AC393CDF42fF43623A15f4aB1`](https://sepolia.etherscan.io/address/0xd16AF9189eDd090AC393CDF42fF43623A15f4aB1) |
| `BloodlockAuction` — sealed-bid relic auctions | [`0x02647CE40F40bE5aFDEE26cD42BBD9145Ccb1704`](https://sepolia.etherscan.io/address/0x02647CE40F40bE5aFDEE26cD42BBD9145Ccb1704) |

All thirteen contracts are source-verified on Etherscan (the first eight on Sourcify too).

Ladder and Versus inherit `BloodlockCore` and DELEGATECALL into the `BloodlockRules` library, which holds every
FHE operation once. Sepolia charges ~1,870 gas per byte of deployed code with a 16.7M gas cap per transaction, so
this split keeps every contract between 1 and 6.6 KB.

## Run it

```bash
# contracts
cd contracts && npm install && npx hardhat test          # 24 tests on the FHEVM mock (incl. the gasless 7702 flow + economy)
npx hardhat vars set MNEMONIC                            # deployer with Sepolia ETH
npx hardhat deploy --network sepolia                     # writes web/src/chain/deployment.json + ABIs
npx hardhat deploy --network sepolia --tags v3           # only the economy: token, vault, lobby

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
| `W` | jump (`W` + toward: front flip, `W` + away: back flip) |
| `S` | block |
| `J` | jab |
| `K` | cross |
| `L` | kick (`S` + `L`: low sweep; any strike in the air: flying kick) |
| `U` | uppercut |
| `I` / `O` | powers |
| `SPACE` | Secret Commit (full meter) |

In the Commit panel, use a click or `1` / `2` / `3` for the style, `↑` / `↓` for the bet, and `Enter` to seal.
Phones get an on-screen pad (flick the stick up to jump); game controllers work too.

**Sound and visuals.** All audio is synthesised in WebAudio (no files): a compressed mix bus with a generated hall
reverb, layered hit / block / whoosh / landing sounds, and a procedural score (war drums, drone, minor ostinato) for
the menus and fights. Strike trails, shockwave rings, landing dust and hit sparks are pooled GPU effects.

## Credits

3D fighters generated with Meshy (free plan, **CC BY 4.0**), rigged in our own Blender pipeline; every move is
procedural IK animation generated in the browser.

This project is not audited, endorsed or operated by Zama. Use at your own risk.
