# BLOODLOCK — project context for Claude

> Read this first. It is the single source of truth for what we are building, why, what is done, and what
> is next. Keep it updated when you finish something or make a decision.

## 1. What this is

**BLOODLOCK** is a 3D browser fighting game (Mortal Kombat / Tekken feel) where every decisive moment is a
**sealed, encrypted mind game settled on Zama FHEVM**. It is Kenny's entry for the
**Zama Developer Program — Mainnet Season 5: Confidential Gaming** bounty.

- Prize pool 5,000 cUSDT (1st 2,500 / 2nd 1,500 / 3rd 1,000).
- **Deadline: Sun 14 Dec 2026, 23:59 AoE** (= Mon 15 Dec 12:59 Lagos time).
- Submission form: https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming
- Required: contracts + **frontend deployed on Sepolia**, docs, a **3-minute demo video recorded by a real
  person (no AI voice/video)**, an X post.
- Judged on: gameplay & UX, **confidentiality design**, **fairness / verifiable randomness**, end-to-end on
  Sepolia, video, code quality & tests.

Owner: Kenny (Kehinde Akinbola), GitHub `Akinbola247`, Nigeria (Africa/Lagos, UTC+1).
Studio brand (intro ident, footer): **BLOOD SHOT STUDIO** — not "Akinbola247" (Kenny, 9 Dec).

## 2. The game design

**Two layers** (redesigned 9 Dec 2026 — the old "Clash on Guard break / 20 s timer" is gone).

- **Layer 1 — Brawl (real-time, off-chain, 60 fps).** Best of 3 rounds (max 5 if rounds are drawn), **120 s per round**,
  KO or more HP at time wins a round. Jab J / cross K / kick L / uppercut U / block S / sweep S+L / jump W (W+toward
  front flip, W+away back flip, any strike in the air = flying kick; physics + spin pivot in `Fighter.fly`, ground
  strikes pass under a jump, uppercut is anti-air, `powers.tryHit` shapes proj/ground/column), plus **two powers per fighter**
  (I / O, cooldowns): Ironhand fireball + Danfo Rush, Nyxa glyph bolt + Phase Step (teleport behind), Korran magma
  hammer throw + quake stomp, Harmattan red lightning (telegraphed) + dust-devil tornado. **Hits and powers take HP.**
  Blocking soaks into Guard; an empty Guard is crushed. Landing hits fills the meter.
- **Layer 2 — Secret Commit (on-chain, encrypted), 3 per fighter per match.** Full meter + SPACE: time stops
  (cinematic: letterbox, orbit, turning seal under the attacker, heartbeat). The attacker seals a style
  `STRIKE`›`GRAB`›`EVADE`›`STRIKE` + a Rage bet (0–4); the defender gets **6 s** to seal a counter (attacker 9 s,
  training 20 s). Winner deals `10 + 8 × bet` (+50 % with their sealed **Hidden Style**); a correct counter reverses
  the hit onto the attacker. The winner performs it (STRIKE uppercut, GRAB throw, EVADE vanish-behind kick).
  Rage: pay the bet, +1 per Commit (+1 more for the winner), max 8, start 4.
- **On-chain activity, gasless.** Ranked: every ~3 s the client posts a 4-byte-per-event move batch to
  `BloodlockMoveLog` (hash-chained per player/match); round results via `reportRound`; Commits via `sealClash` +
  `resolveClash`. Players have **no wallet and no ETH**: an in-browser key delegates to `BloodlockAccount` with
  EIP-7702 and the BLOODLOCK relayer submits/pays (see §6). HUD shows a live tx feed.

**Modes.**
- **Training** — onboarding ends in a training room: an 11-step checklist (walk, jab, cross, kick, uppercut, flip,
  block, power 1, power 2, Secret Commit, counter) against a passive dummy (`AI.passive` + `AI.drill`).
- **Solo Ladder** — 8 floors (The Pit → THE LOCK), each a best-of-3. Boss = roster fighter `floor % 4`,
  HP `60 + 15·floor`. Boss Commit styles/bets come from **`FHE.randEuint8`** — nobody, including us, can know them.
  **Permadeath**: one lost match resets the run.
- **Versus** — 1v1 online. Host creates a room, shares a 5-letter code, guest joins. Peer-to-peer
  (PeerJS/WebRTC, no game server). Each client is authoritative over its own fighter and **its own HP**; hits are
  reported by the attacker and applied/acked by the defender; a KO is declared by the knocked-out side, a time-out
  by the host. Commits (Practice and Ranked) go through the contract,
  both players `reportRound` (mismatch = voided round).
- **Everything is on-chain** (Kenny, 9 Dec): Training, Practice and Ranked all play the Sepolia contracts — Hidden
  Style, move log, Secret Commits (FHE + KMS-verified), round reports, reveal. **Practice vs Ranked** only decides
  whether it *counts*: `Match.ranked`; Practice = `BloodlockLadder.startPractice(fighter, floor, …)` (floor kept in
  localStorage) / `createPvp(fighter, false, …)` and never touches ladder floors, W/L or the leaderboard. Training =
  an unranked floor-0 practice match, closed with a background `forfeit` when you leave. A leftover unranked match is
  closed silently before the next one (`ChainBackend.clearStale`); a leftover Ranked one asks first (ends the run).
- **Economy (v3)** — `BloodToken` cBLOOD (ERC-7984, OZ confidential-contracts 0.5.3): starter 100 via `claimStarter`,
  purse decrypted with `userDecrypt`. `BloodlockVault`: Ranked winner `claimReward` = base + `FHE.randEuint64(16)`;
  Versus sealed wager `stake` (operator + stake in one gasless batch) / `settle` (winner own + min, pot 2·min; only
  ONE client settles: the winner, or side 0 on a draw; the other reads the `Settled` event). `BloodlockLobby`: names,
  presence pings, on-chain challenges (leaderboard CHALLENGE button → inbox poll every 10 s → ACCEPT opens the room).
- **Challenges (10 Dec, v2)** — leaderboard CHALLENGE sends `BloodlockLobby.challenge` at once (no code screen) and
  stores a `Duel` in localStorage (`bloodlock.duels`, 24 h TTL). `pollInbox` (every 10 s) scans `Challenged` to me
  (from `bloodlock.inbox.<addr>`, max 7200 blocks back) and `Answered` for mine; `notifyDuels` alerts once per event.
  The CHALLENGES screen (`#scr-duels`, bell in the top bar) lists INCOMING / SENT. Both sides meet with
  `Room.meet(code)`: claim the peer ID, or join if it is taken. Test fighters (ALPHA_/BRAVO_/T3ST_… names) are hidden
  from the leaderboard; `localStorage bloodlock.showtest = 1` shows them (QA only).
- **AFTER DARK (story district, 10 Dec)** — main menu item 2. `ui/afterdark.ts` (HUD, prompts, panels) drives
  `game/street.ts` (walkable Rust Market road, x∈[-14,14] z∈[-1.8,3.4] = the 16×8 hunt grid; borrows the showcase's
  cached fighters, adds no lights). `front = "street"`; nav only while a panel/modal is open; pad context `"street"`
  (A use, X dig, Y bag, B leave). Keys: daily 5 / 20 h + 2 per street-fight win (≤ 6/day, cap 15). Spots: 6 sealed
  caches, THE LOCK (4 digits 0–7), CREW BOARD, NIGHT AUCTION, KEY BOX, street challenger (= a Practice ladder match on
  floor `npc` via `ChainBackend.startStreetFight`, `setup.street` → runMatch returns the result, then `claimFight`).
  Chain client `chain/world.ts` (`WorldClient`): claims go `askClaim` → `Asked` event handle → `fhePublicDecrypt` →
  `claimHunt/claimLock(true, proof)`. Dig marks / Lock guesses per round are kept in localStorage.
- **Arenas** — `stage.useArena("pit" | "market")` caches both sets and their env bakes; both have the same point-light
  count per power level (2, or 0 on low power), so a swap never recompiles. Ladder floors 1, 4, 6 (0-based) are Rust
  Market; a duel picks by room code; training and menus use the Pit (results stay in the fought arena). `?arena=` forces one.
- **Finisher cameras** — `Match.finisherCam` on the match-winning KO: letterbox, slow motion, three shots (blow, a
  per-fighter signature shot, crane-up hero shot during the taunt). `Match.shot` overrides `stage.frame`.
- **Onboarding** — first visit (`localStorage bloodlock.onboarded`): welcome → fighter account (name + address,
  gas sponsored) → how a fight works → what goes on-chain → training. "How to play" can replay it.

**Why FHE (the pitch for judges).**

| Secret | Hidden from | How |
|---|---|---|
| Secret Commit style + Rage bet | opponent, operator, mempool | `externalEuint8` + input proof, resolved with `FHE.rem/eq/select/min/mul/div` |
| Rage pool | opponent | `euint8`, ACL only for its owner |
| Hidden Style | opponent until match end | sealed at match start |
| Boss moves / bets / style | **everyone** | `FHE.randEuint8()` |

Only **outcome + damage** of each Secret Commit are `makePubliclyDecryptable`; anyone fetches them from the Zama
relayer and submits them with the KMS proof (`FHE.checkSignatures`) → results can't be forged. When a match
ends **every move, bet and style becomes publicly decryptable** and the results screen decrypts and shows the
full Commit history (verifiable fairness). Leaderboards count only these proof-verified results.

**Roster (4 now, 30 planned).** All original characters (do NOT copy MK designs/names):

| id | name | title | accent | feel |
|---|---|---|---|---|
| 0 | IRONHAND ADÉ | The Lagos Anvil | `#E0A440` gold | boxer, bus-park pit champion |
| 1 | NYXA | The Void Sentinel | `#8C6BFF` violet | hooded blade assassin, fast |
| 2 | KORRAN | Molten Titan of Ruins | `#FF8A57` ember | slow lava brute, scale 1.14 |
| 3 | HARMATTAN | The Desert Valkyrie | `#E5384F` red | twin-dagger desert warrior |

Data lives in `web/src/data/fighters.ts` (moves, finisher names, speed, power).

## 3. Repo map

```
zama/
├── CLAUDE.md                ← you are here
├── README.md                ← public README for judges
├── contracts/               Hardhat + @fhevm/solidity 0.11 (Zama template)
│   ├── contracts/BloodlockCore.sol     Secret Commit (sealClash/resolveClash), rounds (_endRound), reveal (abstract)
│   ├── contracts/BloodlockLadder.sol   solo run vs FHE-random boss, reportRound, ladder floors (~10.36 KB)
│   ├── contracts/BloodlockVersus.sol   1v1, both-sides reportRound, timeout claim, pvp W/L (~10.29 KB)
│   ├── contracts/BloodlockMoveLog.sol  hash-chained brawl move batches + player registry (leaderboard)
│   ├── contracts/BloodlockAccount.sol  EIP-7702 delegate: EIP-712 execute(calls, nonce, deadline, sig)
│   ├── contracts/BloodToken.sol        cBLOOD, ERC-7984 confidential token (starter purse, vault-only mint)
│   ├── contracts/BloodlockVault.sol    encrypted Ranked rewards (randEuint64) + sealed Versus wagers
│   ├── contracts/BloodlockLobby.sol    names, presence, challenges (events)
│   ├── contracts/BloodlockWorld.sol    AFTER DARK: keys, sealed caches, hunt, Lock, relics (FHE in WorldRules + WorldSeal libs)
│   ├── contracts/BloodlockCrews.sol    crews, weekly points/turf, encrypted treasury
│   ├── contracts/BloodlockAuction.sol  sealed-bid relic auctions (max 12 bids)
│   ├── test/World.ts                   8 AFTER DARK tests incl. an HCU budget check
│   ├── deploy/deploy_v4.ts             tag v4: WorldRules, WorldSeal, World, Crews, Auction, wire(), minters
│   ├── test/Economy.ts                 7 economy/lobby tests (24 total with Bloodlock.ts)
│   ├── deploy/deploy_v3.ts             tag v3: token, vault, lobby (+ minter), writes deployment.json
│   ├── test/Bloodlock.ts               17 tests on the FHEVM mock (all passing, incl. gasless 7702 flow + Practice)
│   ├── deploy/deploy.ts                deploys all 4, writes web/src/chain/deployment.json + ABIs
│   └── hardhat.config.ts               viaIR + runs:1 (see gotchas), LOCAL_SOLC switch
├── web/                     Vite + TypeScript + Three.js 0.170 client
│   ├── index.html                      boot/gate, intro captions, title, all menu screens, VS, pause, modal, rotate prompt, HUD + on-screen pad, Secret Commit panel, onboarding
│   ├── src/main.ts                     front-end state machine (boot→gate→intro→title→menu→vs→match), screen history, wallet, flows (ladder / versus / training / results / leaderboard / options)
│   ├── src/style.css                   HUD, Secret Commit panel, onboarding, toasts (Anton + Inter self-hosted via @fontsource)
│   ├── src/arcade.css                  the arcade front end: boot, intro, title, MK-style menus, select, VS, pause, on-screen gamepad, phone-landscape compaction (@media max-height 520px)
│   ├── src/ui/nav.ts                   one focus cursor for keyboard / gamepad / mouse / touch; layers (screen, modal, pause), back stack, spatial nav, hint bar
│   ├── src/game/pad.ts                 Gamepad API → synthetic keyboard events (fight vs UI mapping, D-pad auto-repeat, rumble)
│   ├── src/game/menu/logo3d.ts         3D wordmark (Anton subset, extruded), padlock crest, studio medal, studio PMREM env, embers
│   ├── src/game/menu/intro.ts          the cold open (studio ident → Zama card → title slam), its own scene through the same post stack
│   ├── src/game/menu/showcase.ts       menu fighters (cached, never rebuilt) + per-screen cinematic camera + title logo on the camera
│   ├── src/game/menu/anton.typeface.json  glyph subset generated by tools/font-subset.mjs
│   ├── src/game/stage.ts               renderer, lights (key/back/hemi), camera, arena swap, impact(), quality tiers + governor
│   ├── src/game/render/post.ts         post stack: MSAA RT → half-res bloom → ONE final pass (ACES/grade/CA/radial blur/vignette/grain/letterbox/flash)
│   ├── src/game/render/merge.ts        merges static arena meshes per material (draw-call budget)
│   ├── src/game/render/env.ts          bakes a per-arena PMREM environment (graded dome + emissive softboxes)
│   ├── src/game/render/textures.ts     procedural canvas PBR sets (flagstone floor, rock, runes, banners, matte ridges)
│   ├── src/game/render/glsl.ts         shared GLSL noise / fbm (texture-based: one 256² tileable noise texture)
│   ├── src/game/arenas/types.ts        Arena interface (group, env, grade, fog, lighting, update, dispose)
│   ├── src/game/arenas/pit.ts          THE PIT: lava-lake island sanctum (see §8 status)
│   ├── src/game/fighter.ts             GLB load (meshopt), coat/skin repair, fresnel accent rim, attacks, hit logic
│   ├── src/game/anim/rig.ts            procedural animation: two-bone IK rig on the canonical skeleton → baked AnimationClips
│   ├── src/game/anim/moves.ts          the fighting moveset as keyed poses (stance, walk, jab, cross, roundhouse, uppercut, guard, hit, launch, KO, rise, taunt)
│   ├── src/game/match.ts               the match loop: rounds, brawl, AI, powers, net sync, Secret Commit, move log, training hooks
│   ├── src/game/powers.ts              the 8 powers (pooled VFX, projectiles, lightning, teleport…) + Commit seal VFX
│   ├── src/game/ai.ts                  ladder AI
│   ├── src/game/input.ts               keyboard + on-screen gamepad (thumb-stick: slide = walk, pull down = block; face buttons; multi-touch, pointer capture)
│   ├── src/game/fx.ts                  pooled GPU spark particles, damage numbers, WebAudio synth SFX
│   ├── src/ui/hud.ts                   HUD + Secret Commit picker, tx feed, training checklist (writes the DOM only when a value changes)
│   ├── src/ui/portraits.ts             renders tile portraits + tall VS hero shots offscreen (after the intro, off the critical path)
│   ├── src/chain/backend.ts            ChainBackend: every mode on-chain (`ranked` flag), ethers v6 + relayer SDK, tx feed events
│   ├── src/chain/aa.ts                 GaslessAccount: EIP-7702 authorization + EIP-712 batches → relayer
│   ├── src/chain/fhe.ts                talks to public/fhe-worker.js (relayer SDK in a Web Worker: encrypt, publicDecrypt, userDecrypt)
│   ├── src/chain/economy.ts            Economy: purse, rewards, stakes/settle, lobby names/challenges/inbox
│   ├── src/chain/world.ts              WorldClient: AFTER DARK calls (caches, dig, guess, KMS claims, relics, crews, auction)
│   ├── src/game/street.ts              the walkable street scene (props, grid, camera, spots)
│   ├── src/ui/afterdark.ts             AFTER DARK HUD + panels; src/street.css
│   ├── src/game/render/trail.ts        strike trail ribbon (fist/foot during an attack's active window)
│   ├── src/ui/icons.ts                 inline SVG icon set (no emojis anywhere in the game)
│   ├── src/chain/wallet.ts             connectGasless (default) or MetaMask
│   ├── src/chain/rules.ts              plaintext mirror of the contract rules (Practice + UI)
│   ├── src/chain/deployment.json       live Sepolia addresses
│   ├── src/net/peer.ts                 PeerJS room + messages
│   ├── relayer/core.mjs                gas relayer: whitelist, 7702 auth check, simulate, rate limit, serial sends
│   ├── relayer/server.mjs              `npm run relayer` (:8787, reads git-ignored relayer/.env); Vite proxies /api
│   ├── api/relay.mjs                   the same relayer as a Vercel function
│   ├── public/models/*.glb             4 fighters, rigged, 12 clips each, meshopt+webp (<1 MB each)
│   └── public/relayer-sdk/             Zama relayer SDK UMD bundle + wasm (self-hosted)
└── tools/asset-pipeline/    Blender (bpy) scripts: Meshy GLB → rigged, animated, compressed fighter
```

## 4. Live deployment (Sepolia, chainId 11155111) — v2.1 (Practice on-chain), 9 Dec 2026

| contract | address |
|---|---|
| BloodlockRules (FHE library) | `0x7D9b9b5AA69CE7072479e70d7e678304A9285F92` |
| BloodlockLadder | `0x49F27ad34852d6c747b2075CdC77AfAfc496b0E8` |
| BloodlockVersus | `0x29945e362f42723D6668a3E2DB67F8a44C555A25` |
| BloodlockMoveLog | `0xe7F96F453eE1103CE9120A639B2ED29139F8C3C8` |
| BloodlockAccount (7702 delegate) | `0xB911f6524D9a31E81d1ae295010dbdA601A325e5` |
| BloodToken (cBLOOD, ERC-7984) — v3, 10 Dec | `0xA52bf97dc7c756dfF33159A10E87Fc1F84cb0bb3` |
| BloodlockVault — v3 | `0x015Fc1C241Dbfc6F330ab65Eb657b70CD749182a` |
| BloodlockLobby — v3 (from block 12307890) | `0xddF4Abf47c29C3E1d829Cc3D37121B0532Ad39f3` |
| WorldRules / WorldSeal (libs) — v4, 10 Dec | `0xB498a96F02f9Ec1df55E51b7470beBEd8977E1E4` / `0xBc498059C932dFF0Fec2a6C6fFab7A1C3084dAc6` |
| BloodlockWorld — v4 (from block 12309537) | `0xd40FC9b558CB019595095aD300a569DF0DF8CEeD` |
| BloodlockCrews — v4 | `0xd16AF9189eDd090AC393CDF42fF43623A15f4aB1` |
| BloodlockAuction — v4 | `0x02647CE40F40bE5aFDEE26cD42BBD9145Ccb1704` |

All 8 v1–v3 verified on Etherscan + Sourcify (10 Dec); the 5 v4 contracts on Etherscan (`npx hardhat verify`, key via
`HARDHAT_VAR_ETHERSCAN_API_KEY`; hardhat-deploy's `etherscan-verify` hits the retired v1 API). World/Crews minters on
cBLOOD; a first v4 World/Crews pair (`0xfF07…B3e3`, `0x24F5…6ed1`) was superseded and its minter rights revoked. Etherscan key via `npx hardhat vars set ETHERSCAN_API_KEY` (never
commit it); the hardhat Sourcify plugin uses the retired v1 API, so it is disabled and v2 was called directly.

Deployer **and relayer**: `0x6f5aB0EC5755b025978087D45F6c842B61eAD24A` (disposable test key held by Kenny; it was
pasted in chat, so it is test-only forever). It lives only in git-ignored `web/relayer/.env` / host secrets —
never commit it. Deploy: `HARDHAT_VAR_PRIVATE_KEY=0x… npx hardhat deploy --network sepolia` (config falls back to
the MNEMONIC var). v1 (Clash rules) at `0x463c…8A` / `0x2591…cd` and v2 Ladder/Versus `0x8cA2…A5` / `0x707a…63`
(no Practice path) are retired; Rules/MoveLog/Account were reused.
Verified live 9 Dec: gasless first contact + bursts, full Ranked ladder match (3 Commits, KMS decrypt, results
reveal, 17 sponsored tx). Gas: first batch ~1.05M, later move batches ~91k on Sepolia; gas price was ~0.0001 gwei.

**Code: https://github.com/Akinbola247/bloodlock** (public, branch `main`; commits as Akinbola247 only, no Claude
co-author trailers). **Hosting: https://bloodlock.vercel.app** — Vercel project `bloodlock` in Kenny's personal scope ("akinbola247's
projects"), linked from `web/` (`web/.vercel`, git-ignored). Static `web/dist` + the relayer as the serverless
function `web/api/relay.mjs` (`/api/relay`). `RELAYER_PRIVATE_KEY` is a Vercel production secret env var.
Redeploy: `cd web && npx vercel deploy --prod --yes` (CLI deploy of a non-git folder — Kenny is the only author;
never add Claude attribution anywhere). Logs: `npx vercel logs bloodlock.vercel.app`.

## 5. Commands

```bash
# contracts
cd contracts && npm install
npx hardhat test                       # 32 passing on the FHEVM mock
npx hardhat vars set MNEMONIC          # only to redeploy
npx hardhat deploy --network sepolia   # writes web/src/chain/deployment.json + ABIs

# game
cd web && npm install && npm run dev   # http://localhost:5173
npm run build                          # tsc --noEmit + vite build → web/dist
npm run relayer                        # gas relayer on :8787 (RELAYER_PRIVATE_KEY in web/relayer/.env, never commit)
```
Controls: A/D move · S block · J jab · K cross · L kick · U uppercut · I/O powers · SPACE Secret Commit.
Commit panel: 1/2/3 or click, ↑/↓ bet, Enter.

## 6. Gotchas we already paid for (don't relearn them)

- **Sepolia repriced code deposit**: now ~**1,870 gas per deployed byte** (+~0.6M base) and a **16.7M gas cap
  per tx** (was ~1,540/B on 8 Dec). Every distinct FHE operation compiles its own call routine, so all FHE code
  lives in the **`BloodlockRules` library** (external functions on storage pointers, DELEGATECALL — runs in the
  game contract's context, so ACL/allowThis/input proofs/Zama config are unchanged). Sizes: Ladder 6.2 KB,
  Versus 6.6 KB, Rules 5.8 KB. Keep each **< ~8.5 KB runtime** and run an `estimateGas` on the deploy tx first.
  Linking: `getContractFactory(name, { libraries: { BloodlockRules } })`, hardhat-deploy `libraries`.
  The local hardhat mock does NOT reflect this cost.
- `FHE.randEuint8(upperBound)` needs a power of 2 → we use `FHE.rem(FHE.randEuint8(), 3)`.
- Public decryption flow: `FHE.makePubliclyDecryptable(h)` → client `instance.publicDecrypt([h1,h2])`
  → contract `FHE.checkSignatures(handles, abi.encode(v1,v2), proof)`. Handle order must match.
  The hardhat mock exposes the same via `fhevm.publicDecrypt` (returns `clearValues`, `decryptionProof`).
- Relayer SDK in browser: self-hosted UMD at `web/public/relayer-sdk/` → `window.relayerSDK`. The bundle looks for
  its wasm and worker at the **site root** (`/tfhe_bg.wasm`, `/workerHelpers.js`) → `fhe.ts` passes explicit
  `tfheParams`/`kmsParams` URLs and `public/workerHelpers.js` is a root copy. Threads only when
  `crossOriginIsolated` (COOP/COEP: Vite dev + `vercel.json`), else `thread: 0`. Encrypting a Commit takes ~7 s
  threaded (mostly the Zama relayer's input-proof round trip), ~14 s single-threaded on the main thread (freezes).
  The SDK is prewarmed when Ranked is selected. `resolveClash` is posted in the background (the KMS result is
  shown at once); `RankedBackend.settling` gates the next seal / round report / forfeit on it.
- Meshy free plan: only **Meshy 6 Lite** models can be rigged/downloaded; free auto-rig is used up. We rig in
  Blender ourselves (see `tools/asset-pipeline`). Mixamo's auto-rigger failed on these meshes (capes, blades).
- Blender bone-heat weighting fails on AI meshes → custom distance/thickness weighting in `autorig.py`.
- glTF node names: `mixamorig:Hips` becomes `mixamorigHips` in three.js track names.
- Vite dev may log "Multiple instances of Three.js being imported" right after a new `three/examples/jsm`
  import (it re-optimizes deps mid-session). A reload clears it; production builds are fine.
- Tone mapping + sRGB happen in our own final ShaderPass (`post.ts`, `aces()` + `toSRGB()`), not the renderer
  and not OutputPass. Drive exposure via the arena's `grade.exposure`.
- **Never toggle `castShadow`, add/remove lights or change light counts at runtime**: three.js recompiles every
  material (1–2 s freeze). Shadows are faded with `light.shadow.intensity` + `renderer.shadowMap.autoUpdate`.
  Point lights cost per pixel on every material: the fighter rim is a fresnel term (`addRim` in fighter.ts).
- **Perf measurements drift if the Mac is throttling.** Kenny's MacBook (i7-9750H, UHD 630 + 5300M) drops to
  `CPU_Speed_Limit ≈ 26–37` (`pmset -g therm`) with load average 300–550 when Spotlight/mediaanalysisd, a VM and
  another project's Expo server run. Then *every* page stutters (100–500 ms gaps) even though the game costs
  ~3 ms GPU / 3–8 ms JS per frame (69 draw calls, ~138k tris). Check `uptime` + `pmset -g therm` before
  blaming the game. A trivial WebGL page is the control.
- Meshy meshes fuse hands to the coat, and the T-pose conversion swung coat panels out with the arms ("wings").
  `restoreCoat()` in fighter.ts puts non-arm vertices back to the arms-down pose, rebinds them to body bones and
  cuts the fused triangles, once per geometry at load. `fitArmsDown()` searches the original arm pose when a
  model has no entry in `ARMS_DOWN`.
- Fighters face by mirroring (`model.scale.z = scale × facing`, `root.rotation.y = π/2`); moves are authored for
  one side (orthodox, left lead, +X = fighter's left) and mirror for free.
- Embers are GPU-animated points: their size uniform must follow the drawing-buffer height (done in `pit.update`).
- **EIP-7702**: the first relayed tx is type 4 with `authorizationList` (auth nonce = the player's account nonce,
  0 for a fresh key, since the relayer is the sender); later txs must be **type 2** (type 4 with an empty list is
  invalid). The FHEVM hardhat plugin masks provider errors on type-4 `eth_sendTransaction` → tests sign raw.
- **ethers v6 caches identical RPC reads ~250 ms**: stale `getCode` made the relayer refuse batches right after a
  delegation. Relayer and `connectGasless` providers use `cacheTimeout: -1`. Relayer sends are serialized (one
  nonce at a time); concurrent `GaslessAccount.exec` calls wait for the first-contact (authorization) batch.
- On a local `hardhat node`, `waitForTransaction` can hang when no further blocks are mined (automine) — Sepolia is fine.
- **`npx hardhat node` runs the deploy script** (hardhat-deploy) and adds a `31337` entry to
  `web/src/chain/deployment.json` — remove it before shipping.
- **Serverless relayer nonces**: Vercel runs concurrent requests in separate instances, so `serial()` can't order
  them. `send()` skips past a conflicting nonce (never re-prices — that would replace another player's tx). Rarely
  two instances still land the same nonce on different backends of a load-balanced RPC and one hash never mines →
  `GaslessAccount.wait()` re-posts the same signed batch if none of its hashes is known after ~30 s (safe: the
  account's nonce bitmap makes a duplicate revert). Verified: concurrent bursts of 6, 2 × 7 tx, no nonce gap.
- **Reload safety**: `bloodlock.net` / `.pick` / `.style` / options / name / key / practice floor persist in
  localStorage. During a ladder or training match `main.ts` saves `bloodlock.session` every 2 s (match id + the
  private Rage, Commit log, Hidden Style); `beforeunload` asks before leaving a fight. On the next visit
  `offerResume()` reads `ChainBackend.openLadderMatch()` and offers RESUME (continues from the last completed round:
  rounds/commits from the chain, `MatchSetup.resume`), settling a Commit left between seal and KMS result
  (`settlePending`). An interrupted training room is just closed. Versus (P2P) cannot resume.
- **Mobile look**: tiers 0–2 have no MSAA → the final pass runs FXAA (`uFxaa`); the fighter rim uses
  `nonPerturbedNormal` (normal-map detail at silhouettes sparkled when a phone upscales the frame); phones calibrate
  against a 12 ms budget (desktop 9 ms) so capable ones get tier 3. Emulated Pixel (844×390 @3×, CPU ×4): 60 fps
  steady at tier 3 in menus and fights; one 0.3–0.5 s hitch when the intro hands over to the title.
- **Seal gas race (Versus)**: `sealClash` costs ~1.1M as the first seal of a Commit but ~3.3M (Ladder ~3.8M with the
  boss seal) as the second, which runs the FHE resolve. Both players seal at once, so the relayer's estimate can price
  the cheap path and the tx lands second → out of gas. The relayer gives every `sealClash` batch a 5M floor
  (unused gas is not charged).
- **Relayer SDK runs in a Web Worker** (`public/fhe-worker.js`, `importScripts`). The UMD must be served as JS:
  production served `.cjs` as `application/node` and `importScripts` refused it → renamed `relayer-sdk-umd.js`.
- **Load-balanced RPC lag**: `getLogs` with `toBlock: latest` can hit a node behind the head ("invalid block range")
  → always query explicit ranges ending at head−2. `estimateGas` on a lagging node under-prices (a name tx got 88k
  and ran out) → the relayer re-estimates under 100k, has `MIN_GAS` 200k and `HEAVY` floors for claimStarter /
  claimReward / stake / settle.
- **Bloom boxes**: a stack of additive sparks is a huge HDR point and the UnrealBloomPass coarse mips (one texel
  ≈ 100 px at low tiers) upsample it into a glowing square. Fixed in `post.ts`: high-pass clamped to 1.6 and
  `bloomFactors` [1, .8, .36, .12, .04]. Keep new additive effects modest.
- **FHEVM HCU limits** (real `HCULimit` runs in the mock): 20M HCU per tx, 5M sequential depth. `test/World.ts` asserts
  < 75 % for every heavy call (worst: 12-bid auction `finalize` 7.0M). Run `HCU=1 npx hardhat test test/World.ts` to print.
- **No FHE in constructors on Sepolia**: World's first draws (6 caches + hunt + code ≈ 2.7M gas) pushed its deploy over
  16.7M at 1,870 gas/B → they live in the one-time `wire()`. Plain `npx hardhat deploy` on the in-process network has no
  coprocessor, so a constructor that calls FHE reverts there (Sepolia and the test mock are fine).
- Solidity ICE: arrays of encrypted UDVTs (`euint8[4]`, `externalEuint8[4]`) in external library signatures crash the
  compiler → use structs / separate params (`WorldRules.Code`, `Cache[6] storage` is fine).
- ethers v6 `Result.keys` is a method: read tuple getters by index (`playerOf(...)[0]`), not `.keys`.
- PeerJS: the guest says `hello` as soon as the channel opens, before the host listens → `Room` buffers
  hello/match/ready until `next()` consumes them.
- Relayer E2E on a local chain: bundle `src/chain/aa.ts` with esbuild (`--define:import.meta.env=…`), run
  `relayer/server.mjs` with `CHAIN_ID=31337 SEPOLIA_RPC_URL=http://127.0.0.1:8545 ACCOUNT_ADDRESS=… MOVELOG_ADDRESS=…`.
- The pane/sandbox couldn't reach Sepolia RPCs; deploys were signed offline and broadcast via
  `ethereum-sepolia-rpc.publicnode.com`. From Kenny's own terminal, normal `hardhat deploy` works.

## 7. Status (as of 9 Dec 2026, evening Lagos)

Done
- [x] Game design, 4 fighters generated (Meshy), rigged on the canonical skeleton, web-compressed
- [x] v1 contracts deployed to Sepolia (Clash rules) — superseded by v2 (live, §4)
- [x] Web client: menus, fighter select w/ portraits, ladder tower, results w/ decrypt reveal, X share, leaderboard,
      touch controls
- [x] 9 Dec — performance pass, procedural IK moveset, portraits (details in §8)
- [x] 9 Dec — **v2 redesign**: best-of-3 × 120 s rounds, HP damage from hits, uppercut, 8 powers with VFX
      (`powers.ts`) + new clips (cast, hurl, summon, stomp, rush, vanish, grab, charge), Secret Commit (3/match,
      attacker + timed counter, reversal, executions), training room, 5-step onboarding, HUD (round pips, commit
      padlocks, power cooldowns, commit-ready prompt, live tx feed)
- [x] 9 Dec — v2 contracts (Core/Ladder/Versus + MoveLog + Account), 15 tests passing; gas relayer + EIP-7702
      gasless client. Verified: headless onboarding → full training checklist; Practice ladder best-of-3 with
      Commits and KO; two-browser Practice Versus (positions/HP/Commit/round sync); relayer E2E on a local chain
      (first-contact 7702, bursts, concurrent first contact, whitelist 403, forged sig 422, player holds 0 ETH)
- [x] 9 Dec — v2 live on Sepolia (§4) via the BloodlockRules library; full Ranked ladder match verified locally
- [x] 9 Dec — **hosted on Vercel** (https://bloodlock.vercel.app, frontend + relayer function). Verified in
      production: COOP/COEP (threaded FHE), wasm MIME, gasless 7702 first contact + concurrent bursts, Ranked
      ladder in a browser (move logs, round results, Commit seal + KMS-verified result, all sponsored)

- [x] 9 Dec — **arcade front end** (MK-style): boot loader + sound gate (one tap also goes fullscreen + locks
      landscape on phones), 9 s skippable cold open (3D gold BLOOD SHOT STUDIO medal with a red "BS" monogram → "SEALED BY ZAMA FHEVM" → chrome
      BLOODLOCK letters fly in, padlock drops, shackle clanks shut, LOCK ignites), attract title with the 3D logo on
      the camera over the arena + two fighters facing off, MK-style main menu (skewed red highlight bar, MODE
      Practice/Ranked cycler), character select with live 3D fighter + lock-in pose clip `select` + Hidden Style
      step, ladder tower of boss medallions, animated VS splash (match loads underneath), pause menu (freezes
      solo modes, not online), custom confirm modal, options (graphics AUTO/LOW/HIGH, volume, touch pad, shake,
      fullscreen, replay intro/onboarding), rotate-to-landscape prompt, PWA manifest + icons. Keyboard, gamepad,
      mouse and touch all drive one focus cursor. Verified headless at 1280×720 and 844×390 (phone landscape,
      touch): full flow, gamepad (fake Gamepad API) nav + fight + pause, multi-touch stick + jab, stick-down block.

- [x] 10 Dec — **v3 economy + social** (cBLOOD ERC-7984, vault rewards with FHE randomness, sealed wagers, lobby
      challenges from the leaderboard, invite links), FHE in a Web Worker (no seal freeze), results screen right after
      the KO, stale-match recovery (AlreadyInMatch), new Secret Commit panel + SVG icons (no emojis), chain feed with
      Etherscan links, fullscreen fixes, disclaimer in app + README. Verified two-browser on Sepolia: challenge →
      accept → both stakes sealed → forfeit → pot 20 to the winner (purses 110 / 90).
- [x] 10 Dec — **air game + audio/VFX pass**: jump, front/back flip, flying kick, sweep (14 moves per fighter with
      powers + executions), AI jumps/anti-airs/sweeps, camera lifts for jumps; WebAudio rebuilt (compressor, generated
      reverb, layered hits, procedural menu/fight score), strike trails, shockwave rings, landing dust.

- [x] 10 Dec (late) — **challenges inbox + rendezvous** (verified two browsers on Sepolia: sent → LATER → accept from
      CHALLENGES → "accepted" alert → both meet in the room → fight → results), How to Play on one screen (desktop +
      phones), results poster, slim touch training card, wager arrows fixed, options fixed, **Rust Market arena**,
      **finisher cameras** (all 4 fighters verified).

- [x] 10 Dec (night) — **AFTER DARK** (story mode A + crews + auction): v4 contracts live + verified, 32 tests, relayer
      allowlist/HEAVY floors, walkable street + panels. Verified on Sepolia in browsers: daily keys, cache open + decrypt,
      digs (COLD), Lock guess (1/4), crew found + treasury decrypt, relic decrypt, list → second account bids → settle
      (KMS seat proof) → relic moved; street fight won → `claimFight` +2 keys; KMS claim path (cold flag → refused).
      Phone 844×390 touch: stick walk, USE, compact panels.
      Real wins on production (no peeking, a solver on the encrypted answers): treasure found in 5 digs, claimed with the
      KMS proof (+82, tx 0x4cc766ca…); Lock cracked (code 5 4 2 2, 11 guesses in total) and the pot claimed (+410, tx 0x17877be9…).
      Fixed on the way: userDecrypt right after a new ACL grant is refused for a few seconds → `Economy.decrypt` retries.

Next (in priority order)
1. **Ranked versus between two browsers on production**, results reveal, leaderboard. Commit wait is ~35 s
   (option: keep the brawl running while a Commit settles).
2. Watch the relayer balance (`GET /api/relay` shows it) and top up with Sepolia ETH when low.
3. Per-fighter animation flavour (blade slashes for Nyxa/Harmattan, heavier Korran), victory pose, crouch.
4. GRAPHICS PASS §8: more arenas, blade trails per fighter, richer finishers (unique animations). Test the new front end on a
   real phone (landscape, fullscreen, on-screen pad feel) and a real controller.
5. Docs for judges (architecture diagram, FHE flow, gasless flow, how to verify a match), demo video script, X post.
6. Stretch: more fighters, cUSDT / ERC-7984 confidential wagers, spectator mode.

## 8. Graphics quality bar (non-negotiable)

**Status (9 Dec 2026):** done — PMREM environment per arena, ACES + per-arena grade, bloom, vignette, grain,
edge chromatic aberration, radial-blur/CA/flash `stage.impact()` on heavy hits, Clash wins and KO,
Clash cinematic look (letterbox + drained colour keeping reds, via `setOrbit`), PCF shadows that track
the fighters, soft contact shadow + accent ring per fighter, fresnel accent rim per fighter (GTAO and the rim
point lights were removed for performance).

**Performance architecture (9 Dec).** `stage.ts` has 5 quality tiers (render scale 0.5→1.25 of CSS px, MSAA
0/2/4, shadow off/1024/2048, bloom res). Boot benchmark (`calibrate()`, gl.finish timing on the title screen)
picks the ceiling; a median-frame-time governor steps down after 2 slow ~1 s windows, probes up only in menus
(`stage.busy` during fights), and **undoes a step that didn't help** (CPU-bound → lower res only looks worse).
`?gfx=low` pins tier 1 + light arena, `?gfx=high` pins tier 4; console logs `[gfx] quality tier N`. Uncapped
headless at 2× DPR: 135–150 fps at tier 3.
The Pit: flagstone dais with lava in the cracks (heartbeat pulse), rune circle, fluted columns + lintel with
gold padlock, the Lock gate with turning seal, braziers with shader fire + flicker lights + sparks, cloth banners
(vertex wave), animated lava lake, steam cards, god rays, GPU embers, sky dome with clouds + blood moon,
3 matte ridge layers. All procedural (zero image downloads). `?gfx=low|high` forces the quality path.
Rust Market (10 Dec): wet asphalt with glossy puddles + light streaks, stalls with corrugated rust roofs, tarps,
umbrellas, instanced produce, danfo, festoon bulbs (instanced + one glow point cloud), power lines, facade atlas (one
draw call for every building front), neon, drizzle (GPU line streaks), suya grill smoke + sparks.
Not done yet: colour LUTs (parametric grade instead), blade trails per fighter. Mid-Android is unverified — test on a real phone.

Kenny's words: **"the graphics must be so good"**. The reference is Mortal Kombat / Tekken presentation,
not a tech demo. Every visual change should move toward this list, and nothing ships that looks cheap.

Rendering
- Physically based lighting with an **environment map** (PMREM from a dark HDRI or `RoomEnvironment`) so the
  PBR textures (metal, leather, skin) actually read; keep ACES filmic tone mapping.
- **Post-processing stack** via `three/examples/jsm/postprocessing` (or pmndrs `postprocessing`):
  bloom on embers/rim lights/special effects, subtle SSAO/GTAO for contact, vignette, film grain,
  colour grading LUT per arena, chromatic aberration + radial blur pulse on heavy hits and Clash wins.
- Soft shadows (PCFSoft or VSM), contact shadow under each fighter.
- Character rim lights tinted with each fighter's accent; specular highlights on weapons.

Arena
- Replace box pillars with a real set: modelled/AI-generated ruins, braziers with animated fire, banners,
  cracked lava floor with emissive veins, fog volumes / god rays, a parallax background matte painting.
  At least 2 arenas (e.g. "The Pit" lava ruins, "Rust Market" Lagos-night market) chosen per floor.

Combat feel
- Hit-stop, camera shake, slow-mo on KO (exists — tune), plus: impact flashes, blood/ember particles with
  GPU instancing, weapon trails for Nyxa/Harmattan, screen-space shockwave on Specials, decals on floor.
- Clash lock-up = a cinematic: letterbox bars, both fighters in a bind, camera orbit, heartbeat audio,
  sealed-padlock VFX, then a dramatic reveal cut.
- Finishers per fighter (`finisher` field) as short camera-directed sequences.

UI
- Health/Guard bars with damage-lag chunks, portraits per fighter, animated VS screen, character-select
  lineup of all 4 in 3D with idle anims and lighting, results screen styled like a fight poster.

Performance budget (must hold on mid phones)
- 60 fps desktop, 30+ fps mid Android; first load < ~8 MB before fighters stream; fighters < 1 MB each
  (meshopt + webp, 1024 textures); `Stage.lowPower` (mobile / ≤4 cores / `?gfx=low`) starts at tier 1 with
  smaller arena textures, fewer embers/mist and no brazier lights.
- Always check a change in headless Chrome screenshots (see §9) before calling it done.

## 9. How to verify visually

A Playwright smoke script was used during development. On Kenny's Mac, launch the cached
"Google Chrome for Testing" with `--use-angle=metal --enable-gpu` for real-GPU speed (60 fps); SwiftShader otherwise:
open the dev/preview server, click `[data-go=ladder]` → `.card[data-id=…]` → `#scr-select .go` →
`#scr-ladder .go`, press keys to fight, wait for `#clash:not(.hidden)`, pick `[data-move]`/`[data-bet]`,
click `.seal`, screenshot each step. SwiftShader runs ~4× slow, so a 20 s round takes ~80 s real time.

Front-end test hooks (production build too): `window.__bl.state()` → `{front, paused, modal, screen, phase, focus,
tier, introT}`; `?nointro` skips boot gate + intro (goes straight to the title); `?gfx=low|high`. A fake pad:
override `navigator.getGamepads` to return an object with `buttons[i].pressed` and poll happens every frame.
SwiftShader renders tiers 3–4 (MSAA) black in this sandbox — that predates the front end; test with `?gfx=low`.

## 10. Conventions

- TypeScript strict; no framework (plain DOM UI). Keep `src/chain/rules.ts` in lock-step with
  `BloodlockCore._seal()` — a rule change must touch both + the tests.
- Contracts: keep the Core/Ladder/Versus split and the < 10 KB size budget; every new rule gets a test.
- Never commit secrets (`.env`, mnemonics, private keys). Hardhat secrets go in `npx hardhat vars`.
- Credit Meshy (CC BY 4.0) and Quaternius (CC0) in the game footer and README.
- Front end: animate only transform/opacity (no backdrop-filter, no animated shadows/filters/letter-spacing);
  every screen must fit a 320 px-tall phone; never add/remove lights at runtime (menu lighting changes
  intensities only); new focusable controls need no wiring — `nav.ts` picks up buttons / `[data-nav]`.
- Kenny prefers a respectful, semi-formal tone; give him short status updates and exact commands.
