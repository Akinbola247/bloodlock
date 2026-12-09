import "./style.css";
import * as THREE from "three";
import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";
import { Stage } from "./game/stage";
import { Input } from "./game/input";
import { Fx } from "./game/fx";
import { Fighter } from "./game/fighter";
import { Match, type MatchResult, type MatchEvent } from "./game/match";
import { Hud, moveName } from "./ui/hud";
import { FIGHTERS, FLOORS, bossHp } from "./data/fighters";
import { PracticeBackend, RankedBackend, arenaAddresses, leaderboard, LADDER_ABI, VERSUS_ABI, MOVELOG_ABI, type Backend } from "./chain/backend";
import { connectGasless, connectInjected, hasInjected, hasLocalKey, balanceOf, short, SEPOLIA_RPC, SEPOLIA_CHAIN_ID, type Account } from "./chain/wallet";
import { relayerInfo, type RelayerInfo } from "./chain/aa";
import { getFhe } from "./chain/fhe";
import { Room } from "./net/peer";
import { renderPortraits } from "./ui/portraits";

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];

// ------------------------------------------------------------------ boot
const stage = new Stage($("#gl"));
const input = new Input();
const hud = new Hud();
const fx = new Fx(stage.scene, stage.camera, $("#fxlayer"));
if (import.meta.env.DEV) Object.assign(window, { __stage: stage });
fx.prewarm();
const portraits: Record<number, string> = {};
void stage
  .prewarm()
  .then(() => new Promise((r) => requestAnimationFrame(r)))
  .then(() => stage.calibrate())
  .then(() =>
    renderPortraits(FIGHTERS, stage.arena.env, (id, url) => {
      portraits[id] = url;
      const img = document.querySelector<HTMLImageElement>(`.card[data-id="${id}"] .pt img`);
      if (img) (img.src = url), img.classList.add("in");
    }),
  )
  .catch((e) => console.warn("portraits", e));
input.bindTouch($("#hud"));

let net: "practice" | "ranked" = "practice";
let account: Account | null = null;
let practice = new PracticeBackend();
let ranked: RankedBackend | null = null;
let mode: "ladder" | "versus" = "ladder";
let pick = 0;
let style = 0;
let match: Match | null = null;
let preview: Fighter | null = null;
let lastResult: { result: MatchResult; setup: any } | null = null;
let room: Room | null = null;

function toast(msg: string, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), ms);
}
function loading(msg: string | null) {
  $("#loading").classList.toggle("hidden", msg === null);
  if (msg) $(".ltext", $("#loading")).textContent = msg;
}
function show(id: string) {
  $("#menu").classList.remove("hidden");
  $$(".screen").forEach((s) => s.classList.toggle("hidden", s.id !== id));
}
function backend(): Backend {
  return net === "ranked" && ranked ? ranked : practice;
}
const explorer = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;

// ------------------------------------------------------------------ main loop
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  stage.tickAmbient(dt);
  if (match) match.update(dt);
  else {
    if (preview) {
      preview.update(dt);
      preview.root.rotation.y += dt * 0.35;
    }
    stage.frame(-0.6, 0.6, dt, true);
  }
  stage.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

async function showPreview(id: number) {
  const f = new Fighter(FIGHTERS[id]);
  await f.load(stage.scene);
  if (match) return f.dispose(stage.scene);
  preview?.dispose(stage.scene);
  preview = f;
  f.x = 0;
  f.play("taunt", 0);
  f.setState("victory");
  f.root.rotation.y = 0.4;
  stage.setAccents(FIGHTERS[id].color, "#E5384F");
}

// ------------------------------------------------------------------ title / account
const NAME_KEY = "bloodlock.name";
const ONBOARDED_KEY = "bloodlock.onboarded";
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};
let relayer: RelayerInfo | null = null;
const fighterName = () => store.get(NAME_KEY) || "FIGHTER";

/** the default account: in-browser key + EIP-7702 smart account, gas paid by the relayer */
function ensureGasless() {
  const addrs = arenaAddresses();
  if (account || !addrs) return;
  account = connectGasless(addrs.account);
  ranked = new RankedBackend(account, addrs);
  void relayerInfo().then((r) => {
    relayer = r;
    renderWallet();
  });
}

function renderWallet() {
  const w = $(".wallet");
  if (net === "practice") {
    w.innerHTML = `<span>Practice runs the same rules off-chain — <b>${fighterName()}</b></span>`;
    return;
  }
  const addrs = arenaAddresses();
  if (!addrs) {
    w.innerHTML = `<span>⚠ The v2 Ranked contracts are not deployed in this build yet — Practice has every feature.</span>`;
    return;
  }
  ensureGasless();
  if (!account) return;
  // start downloading + initialising the Zama SDK now, so the first Ranked fight doesn't wait for it
  void getFhe(account.network).catch((e) => console.warn("fhe prewarm", e));
  const link = (a: string, t: string) => `<a style="color:#ff8a57" target="_blank" href="https://sepolia.etherscan.io/address/${a}">${t}</a>`;
  if (account.kind === "gasless") {
    const rel = relayer
      ? `⛽ gas sponsored by relayer ${link(relayer.address, short(relayer.address))}`
      : `⚠ relayer unreachable — Ranked moves can't be sent right now`;
    w.innerHTML =
      `<span><b>${fighterName()}</b> · ${link(account.address, short(account.address))} · smart account (EIP-7702)</span><span>${rel}</span>` +
      (hasInjected() ? `<button class="cw">USE MY WALLET INSTEAD</button>` : "");
    w.querySelector(".cw")?.addEventListener("click", () => connectWallet());
    return;
  }
  w.innerHTML = `<span>Wallet ${link(account.address, short(account.address))} · you pay gas</span><span class="bal">…</span><button class="cg">GO GASLESS</button>`;
  w.querySelector(".cg")?.addEventListener("click", () => {
    account = null;
    ranked = null;
    renderWallet();
  });
  balanceOf(account).then((b) => {
    const el = w.querySelector(".bal");
    if (el) el.textContent = `${Number(b).toFixed(4)} Sepolia ETH`;
  });
}

async function connectWallet() {
  try {
    loading("Connecting…");
    account = await connectInjected();
    ranked = new RankedBackend(account, arenaAddresses()!);
    toast("Wallet connected — you pay your own gas in this mode");
  } catch (e: any) {
    toast(e?.message || "Could not connect");
  } finally {
    loading(null);
    renderWallet();
  }
}

$$<HTMLButtonElement>("[data-net]").forEach((b) =>
  b.addEventListener("click", () => {
    net = b.dataset.net as any;
    $$("[data-net]").forEach((x) => x.classList.toggle("on", x === b));
    renderWallet();
  }),
);

$$<HTMLButtonElement>("[data-go]").forEach((b) =>
  b.addEventListener("click", () => {
    fx.unlock();
    const go = b.dataset.go!;
    if (go === "ladder" || go === "versus") {
      if (net === "ranked" && !ranked) return toast("Ranked isn't deployed in this build yet — Practice has every feature");
      mode = go;
      renderSelect();
      show("scr-select");
    } else if (go === "board") renderBoard();
    else if (go === "how") show("scr-how");
    else if (go === "training") void startTraining();
  }),
);
$$(".back").forEach((b) =>
  b.addEventListener("click", () => {
    room?.close();
    room = null;
    show("scr-title");
  }),
);
$(".reonboard").addEventListener("click", () => openOnboarding());
$(".howtrain").addEventListener("click", () => void startTraining());

// ------------------------------------------------------------------ onboarding
let obStep = 0;
function obGo(n: number) {
  obStep = n;
  const pages = $$(".obpage");
  pages.forEach((p) => p.classList.toggle("on", Number(p.dataset.step) === n));
  $(".obsteps").innerHTML = pages.map((_, i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("");
  if (n === 1) {
    // create (or reopen) the fighter account
    const addrs = arenaAddresses();
    const acc = account ?? connectGasless(addrs?.account ?? ZeroAddress);
    if (addrs && !account) {
      account = acc;
      ranked = new RankedBackend(acc, addrs);
    }
    $(".obaddr").textContent = acc.address;
    const inp = $<HTMLInputElement>(".obname input");
    inp.value = store.get(NAME_KEY) ?? "";
    setTimeout(() => inp.focus(), 50);
  }
  if (n === 4) $(".obwho").textContent = fighterName();
}
function openOnboarding() {
  $("#onboard").classList.remove("hidden");
  $(".obpage[data-step='1'] p b").textContent = hasLocalKey() ? "already in this browser" : "inside this browser";
  obGo(0);
}
function closeOnboarding() {
  $("#onboard").classList.add("hidden");
  store.set(ONBOARDED_KEY, "1");
  renderWallet();
  show("scr-title");
}
$$(".obnext").forEach((b) =>
  b.addEventListener("click", () => {
    fx.unlock();
    if (obStep === 1) {
      const v = $<HTMLInputElement>(".obname input").value.trim().toUpperCase().replace(/[^A-Z0-9_ .-]/g, "");
      store.set(NAME_KEY, v || "FIGHTER");
    }
    obGo(obStep + 1);
  }),
);
$$(".obback").forEach((b) => b.addEventListener("click", () => obGo(Math.max(0, obStep - 1))));
$(".obskip").addEventListener("click", closeOnboarding);
$(".obdone").addEventListener("click", closeOnboarding);
$(".obtrain").addEventListener("click", () => {
  closeOnboarding();
  void startTraining();
});
$(".obname input").addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Enter") $<HTMLButtonElement>(".obpage[data-step='1'] .obnext").click();
});

// ------------------------------------------------------------------ fighter select
function renderSelect() {
  const c = $(".cards");
  c.innerHTML = FIGHTERS.map(
    (f) => `<div class="card ${f.id === pick ? "sel" : ""}" data-id="${f.id}" style="--c:${f.color}">
      <div class="pt"><img alt="${f.name}" ${portraits[f.id] ? `src="${portraits[f.id]}" class="in"` : ""}></div>
      <div class="cn">${f.name}</div><div class="ct">${f.title} · ${f.origin}</div>
      <div class="cb">${f.bio}</div>
      <div class="stat">SPD <i><b style="width:${(f.speed / 3) * 100}%"></b></i></div>
      <div class="stat">PWR <i><b style="width:${(f.power / 1.35) * 100}%"></b></i></div>
      <div class="mv">${f.moves.light} · ${f.moves.heavy} · ${f.moves.kick} · ${f.moves.special}<br>⚡ ${f.powers[0].name} · ${f.powers[1].name}<br>☠ ${f.finisher}</div>
    </div>`,
  ).join("");
  $$(".card", c).forEach((el) =>
    el.addEventListener("click", () => {
      pick = Number(el.dataset.id);
      renderSelect();
      showPreview(pick);
    }),
  );
  $$("[data-style]").forEach((b) => b.classList.toggle("on", Number(b.dataset.style) === style));
}
$$("[data-style]").forEach((b) =>
  b.addEventListener("click", () => {
    style = Number(b.dataset.style);
    renderSelect();
  }),
);
$(".go", $("#scr-select")).addEventListener("click", async () => {
  if (mode === "ladder") {
    await renderTower();
    show("scr-ladder");
  } else {
    $(".vsstatus").innerHTML = "";
    show("scr-versus");
  }
});

// ------------------------------------------------------------------ ladder
async function renderTower() {
  let floor = 0;
  try {
    floor = await backend().ladderFloor();
  } catch {
    /* offline */
  }
  $(".tower").innerHTML = FLOORS.map((name, i) => {
    const boss = FIGHTERS[i % 4];
    return `<div class="floor ${i === floor ? "cur" : i < floor ? "done" : ""}"><b>${name}</b><span style="color:${boss.color}">${boss.name} · ${bossHp(i)} HP</span></div>`;
  }).join("");
  $(".go", $("#scr-ladder")).textContent = `ENTER ${FLOORS[floor].split("—")[0].trim().toUpperCase()}`;
}
$(".go", $("#scr-ladder")).addEventListener("click", startLadder);

async function startLadder() {
  const be = backend();
  try {
    if (be.kind === "ranked") {
      const active = await (be as RankedBackend).activeMatch("ladder");
      if (active !== "0") {
        if (!confirm(`You have an unfinished on-chain match #${active}. Forfeit it and start a new run?`)) return;
        loading("Forfeiting the old match…");
        await be.forfeit(active);
      }
    }
    loading(be.kind === "ranked" ? "Sealing your Hidden Style on Zama…" : "Entering the pit…");
    const st = await be.startLadder(pick, style, (m) => loading(m));
    const setup = {
      mode: "ladder" as const,
      backend: be,
      defs: [FIGHTERS[pick], FIGHTERS[st.bossFighter]] as [any, any],
      mySide: 0 as const,
      matchId: st.matchId,
      maxHp: [100, st.bossHp] as [number, number],
      floor: st.floor,
      floorName: FLOORS[st.floor],
      style,
      tags: [fighterName(), be.kind === "ranked" ? "FHE-RANDOM BOSS" : "BOSS"] as [string, string],
    };
    await runMatch(setup);
  } catch (e: any) {
    console.error(e);
    loading(null);
    toast(e?.shortMessage || e?.message || "Something went wrong");
  }
}

// ------------------------------------------------------------------ versus
$(".hostbtn").addEventListener("click", async () => {
  const st = $(".vsstatus");
  try {
    room?.close();
    room = new Room();
    st.textContent = "Opening a room…";
    const code = await room.host();
    st.innerHTML = `Share this code with your opponent<span class="big">${code}</span>waiting for them to join…`;
    await room.waitForGuest();
    await versusHandshake(room);
  } catch (e: any) {
    st.textContent = "⚠ " + (e?.message || e);
  }
});
$(".joinbtn").addEventListener("click", async () => {
  const st = $(".vsstatus");
  const code = $<HTMLInputElement>(".code").value;
  if (code.length < 5) return toast("Enter the 5-letter room code");
  try {
    room?.close();
    room = new Room();
    st.textContent = "Connecting…";
    await room.join(code);
    await versusHandshake(room);
  } catch (e: any) {
    st.textContent = "⚠ " + (e?.message || e);
  }
});

async function versusHandshake(r: Room) {
  const st = $(".vsstatus");
  const be = backend();
  const helloP = r.next("hello", 20000);
  r.send({ t: "hello", fighter: pick, address: account?.address, ranked: be.kind === "ranked", name: fighterName() });
  const hello = await helloP;
  if (hello.ranked !== (be.kind === "ranked")) {
    st.textContent = "⚠ One of you is in Practice and the other in Ranked — both pick the same mode.";
    return;
  }
  const mySide: 0 | 1 = r.isHost ? 0 : 1;
  let matchId = "p2p";
  if (be.kind === "ranked") {
    const stale = await (be as RankedBackend).activeMatch("versus");
    if (stale !== "0") {
      st.textContent = `Closing your unfinished versus match #${stale}…`;
      (be as RankedBackend).useVersus();
      await be.forfeit(stale).catch(async () => (be as RankedBackend).versus.cancelPvp(stale).then((t: any) => t.wait()));
    }
    if (r.isHost) {
      st.textContent = "Creating the on-chain match…";
      matchId = await be.createPvp(pick, style, (m) => (st.textContent = m));
      const readyP = r.next("ready", 180000);
      r.send({ t: "match", matchId });
      st.textContent = "Waiting for opponent to join on-chain…";
      await readyP;
    } else {
      st.textContent = "Waiting for the host to open the match…";
      const m = await r.next("match", 180000);
      matchId = m.matchId;
      await be.joinPvp(matchId, pick, style, (x) => (st.textContent = x));
      r.send({ t: "ready" });
    }
  } else {
    const readyP = r.next("ready", 20000);
    r.send({ t: "ready" });
    await readyP;
  }
  const defs = mySide === 0 ? [FIGHTERS[pick], FIGHTERS[hello.fighter]] : [FIGHTERS[hello.fighter], FIGHTERS[pick]];
  const rival = hello.name || (hello.address ? short(hello.address) : "RIVAL");
  const tags: [string, string] = mySide === 0 ? [fighterName(), rival] : [rival, fighterName()];
  await runMatch({ mode: "pvp", backend: be, defs, mySide, matchId: Promise.resolve(matchId), maxHp: [100, 100], style, room: r, tags });
}

// ------------------------------------------------------------------ match lifecycle
async function runMatch(setup: any, onMatch?: (m: Match) => void) {
  loading("Loading fighters…");
  preview?.dispose(stage.scene);
  preview = null;
  $("#menu").classList.add("hidden");
  const be: Backend = setup.backend;
  const m = new Match(setup, stage, input, fx, hud);
  match = m;
  if (import.meta.env.DEV) Object.assign(window, { __match: m });
  be.onTx = setup.mode === "training" ? undefined : (e) => hud.chain(e, account?.kind === "gasless");
  try {
    await m.load();
  } catch (e) {
    loading(null);
    m.dispose();
    match = null;
    show("scr-title");
    throw e;
  }
  loading(null);
  onMatch?.(m);
  const result = await m.start();
  be.onTx = undefined;
  await new Promise((r) => setTimeout(r, 400));
  m.dispose();
  match = null;
  if (setup.mode === "training") {
    show("scr-title");
    showPreview(pick);
    toast(result.note === "Training complete" ? "Training complete — you're ready for the ladder" : "Training closed", 3200);
    return;
  }
  lastResult = { result, setup };
  await renderResult();
}

$(".pausebtn").addEventListener("click", async () => {
  if (!match) return;
  if (match.practiceRoom) return match.finishTraining();
  if (confirm("Forfeit this match?")) await match.forfeit();
});
$(".tskip").addEventListener("click", () => match?.finishTraining());

// ------------------------------------------------------------------ training room
async function startTraining() {
  fx.unlock();
  practice.startTraining(style);
  const dummy = (pick + 1) % FIGHTERS.length;
  const steps: { text: () => string; setup?: (m: Match) => void; done: (e: MatchEvent) => boolean }[] = [
    { text: () => "Walk with <kbd>A</kbd> / <kbd>D</kbd>", done: (e) => e.e === "walk" && e.dist > 2 },
    { text: () => "Close in and <b>jab</b> — <kbd>J</kbd>", done: (e) => e.e === "land" && e.kind === "light" && !e.blocked },
    { text: () => "Throw a <b>cross</b> — <kbd>K</kbd>", done: (e) => e.e === "land" && e.kind === "heavy" && !e.blocked },
    { text: () => "Land a <b>kick</b> — <kbd>L</kbd>", done: (e) => e.e === "land" && e.kind === "kick" && !e.blocked },
    { text: () => "Launch them with an <b>uppercut</b> — <kbd>U</kbd>", done: (e) => e.e === "land" && e.kind === "upper" && !e.blocked },
    {
      text: () => "Here it comes — hold <kbd>S</kbd> to <b>block</b>",
      setup: (m) => m.ai && (m.ai.drill = "attack"),
      done: (e) => e.e === "blocked",
    },
    {
      text: () => `Power one: <b>${FIGHTERS[pick].powers[0].name}</b> — <kbd>I</kbd>`,
      setup: (m) => m.ai && (m.ai.drill = ""),
      done: (e) => e.e === "cast" && e.kind === "p1",
    },
    { text: () => `Power two: <b>${FIGHTERS[pick].powers[1].name}</b> — <kbd>O</kbd>`, done: (e) => e.e === "cast" && e.kind === "p2" },
    {
      text: () => "Your meter is full. Press <kbd>SPACE</kbd> for a <b>Secret Commit</b>: pick a style, set a Rage bet, SEAL",
      setup: (m) => {
        m.me.meter = 100;
        m.commitsLeft = [3, 3];
      },
      done: (e) => e.e === "commitDone" && e.attacker === 0,
    },
    {
      text: () => "Your rival commits! Guess their style and <b>seal the counter</b> before the timer ends",
      setup: (m) => m.ai && (m.ai.drill = "commit"),
      done: (e) => e.e === "commitDone" && e.attacker === 1,
    },
  ];
  let i = 0;
  const setup = {
    mode: "training" as const,
    backend: practice,
    defs: [FIGHTERS[pick], FIGHTERS[dummy]],
    mySide: 0 as const,
    matchId: Promise.resolve("training"),
    maxHp: [100, 100] as [number, number],
    floor: 0,
    style,
    tags: [fighterName(), "SPARRING"] as [string, string],
  };
  await runMatch(setup, (m) => {
    m.practiceRoom = true;
    if (m.ai) m.ai.passive = true;
    const showStep = () => hud.training(`TRAINING · ${i + 1}/${steps.length}`, steps[i].text(), i, steps.length);
    showStep();
    m.onEvent = (e) => {
      if (i >= steps.length || !steps[i].done(e)) return;
      hud.trainingDone();
      fx.sReveal();
      i++;
      if (i >= steps.length) {
        if (m.ai) m.ai.drill = "";
        hud.training("TRAINING COMPLETE", "You know every move. The ladder is waiting.", steps.length, steps.length);
        hud.banner("READY", "gold", 1600);
        setTimeout(() => m.finishTraining(), 2600);
        return;
      }
      // the next lesson starts once the current action has played out (and after a Commit's cinematic)
      setTimeout(() => {
        if (match !== m) return;
        steps[i].setup?.(m);
        showStep();
      }, e.e === "commitDone" ? 2200 : 500);
    };
  }).catch((e) => {
    console.error(e);
    toast(e?.message || "Could not open the training room");
  });
}

async function renderResult() {
  const { result, setup } = lastResult!;
  show("scr-result");
  showPreview(pick);
  const t = $(".resulttitle");
  t.textContent = result.draw ? "DRAW" : result.won ? "VICTORY" : "DEFEAT";
  t.className = `resulttitle ${result.won ? "win" : "lose"}`;
  let sub = "";
  if (setup.mode === "ladder") {
    sub = result.won
      ? setup.floor >= 7
        ? "THE LOCK IS BROKEN. Ladder cleared — your run is on the leaderboard."
        : `${FLOORS[setup.floor]} cleared. The next floor is waiting.`
      : `Your run ends on ${FLOORS[setup.floor]}. Permadeath — start again from Floor 1.`;
  } else sub = result.note ?? (result.won ? "Your rival's seal broke first." : "Outsealed. Run it back.");
  const me = setup.mySide as 0 | 1;
  $(".resultsub").innerHTML =
    `<div class="resultrounds"><span class="${result.won ? "w" : "l"}">ROUNDS ${result.wins[me]} – ${result.wins[1 - me]}</span><span>SECRET COMMITS ${result.commits.length}</span>${
      result.txs.length || (ranked?.hashes.length ?? 0) ? `<span>⛓ ${setup.backend.hashes?.length ?? result.txs.length} TX</span>` : ""
    }</div><div style="margin-top:10px">${sub}</div>`;
  $(".again").textContent = setup.mode === "ladder" ? (result.won ? "NEXT FLOOR" : "NEW RUN") : "MENU";
  const hashes: string[] = setup.backend.hashes?.length ? setup.backend.hashes : result.txs;
  $(".txs").innerHTML = hashes.length
    ? `On-chain proof (${hashes.length} tx${account?.kind === "gasless" ? ", all gas sponsored" : ""}): ${hashes
        .slice(-6)
        .map((h) => `<a target="_blank" href="${explorer(h)}">${h.slice(0, 10)}…</a>`)
        .join(" · ")}`
    : "";
  if (setup.backend.hashes) setup.backend.hashes = [];
  // the fairness reveal: every Secret Commit, with who launched it
  const rows = result.commits.map((c, i) => ({
    i,
    who: c.attacker === me ? "YOU" : "RIVAL",
    round: c.round,
    me: `${moveName(c.myMove)} ×${c.myBet}`,
    opp: c.oppMove !== undefined ? `${moveName(c.oppMove)} ×${c.oppBet}` : "🔒",
    c,
  }));
  const table = (rs: typeof rows) =>
    `<table><tr><th>#</th><th>RD</th><th>COMMITTED BY</th><th>YOU</th><th>OPPONENT</th><th>RESULT</th></tr>${rs
      .map((r) => {
        const myWin = r.c.outcome === (me === 0 ? 2 : 1);
        const res = r.c.outcome === 0 ? "deflected" : myWin ? `+${r.c.damage}` : `-${r.c.damage}`;
        return `<tr><td>${r.i + 1}</td><td>${r.round}</td><td>${r.who}</td><td>${r.me}</td><td>${r.opp}</td><td>${res}</td></tr>`;
      })
      .join("")}</table>`;
  $(".revealtable").innerHTML = rows.length ? table(rows) : `<div class="txs">No Secret Commits this match.</div>`;
  if (setup.backend.kind === "ranked" && setup.backend.revealHistory && result.matchId && rows.length) {
    $(".revealtable").insertAdjacentHTML("beforeend", `<div class="txs">Decrypting every sealed move from the public reveal…</div>`);
    try {
      const hist = await setup.backend.revealHistory(result.matchId);
      hist.forEach((h: any, i: number) => {
        if (!rows[i]) return;
        const opp = me === 0 ? h.m2 : h.m1;
        const ob = me === 0 ? h.b2 : h.b1;
        rows[i].opp = `${moveName(opp)} ×${ob}`;
      });
      $(".revealtable").innerHTML = table(rows) + `<div class="txs">✔ Every Secret Commit above was decrypted from the chain after the match — anyone can re-check it.</div>`;
    } catch (e) {
      console.warn(e);
    }
  }
}

$(".again").addEventListener("click", async () => {
  if (!lastResult) return show("scr-title");
  if (lastResult.setup.mode === "ladder") {
    await renderTower();
    show("scr-ladder");
  } else {
    room?.close();
    room = null;
    show("scr-title");
  }
});
$(".home").addEventListener("click", () => {
  room?.close();
  room = null;
  show("scr-title");
});
$(".share").addEventListener("click", () => {
  if (!lastResult) return;
  const { result, setup } = lastResult;
  const me = setup.mySide;
  const grid = result.commits.map((c) => (c.outcome === 0 ? "⬜" : c.outcome === (me === 0 ? 2 : 1) ? "🟥" : "⬛")).join("");
  const line =
    setup.mode === "ladder"
      ? `${result.won ? "Cleared" : "Fell on"} ${FLOORS[setup.floor].split("—")[0].trim()} of the BLOODLOCK ladder as ${setup.defs[0].name} (${result.wins[0]}–${result.wins[1]})`
      : `${result.won ? "Won" : "Lost"} a sealed-move duel in BLOODLOCK as ${setup.defs[me].name} (${result.wins[me]}–${result.wins[1 - me]})`;
  const text = `${line}\nSecret Commits: ${grid || "none"}\nEvery Secret Commit encrypted with @zama_fhe FHE — nobody saw my moves. Zero gas.\n`;
  window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(location.href)}`, "_blank");
});

// ------------------------------------------------------------------ leaderboard
async function renderBoard() {
  show("scr-board");
  const b = $(".board");
  const addrs = arenaAddresses();
  if (!addrs) {
    b.innerHTML = `<div style="padding:16px">The Ranked contracts aren't deployed in this build yet.</div>`;
    return;
  }
  b.innerHTML = `<div style="padding:16px">Reading the chain…</div>`;
  try {
    const rp = new JsonRpcProvider(SEPOLIA_RPC, SEPOLIA_CHAIN_ID, { staticNetwork: true });
    const rows = await leaderboard(new Contract(addrs.ladder, LADDER_ABI, rp), new Contract(addrs.versus, VERSUS_ABI, rp), new Contract(addrs.moveLog, MOVELOG_ABI, rp));
    b.innerHTML = rows.length
      ? `<table><tr><th>#</th><th>FIGHTER</th><th>LADDER</th><th>CLEARS</th><th>PVP</th></tr>${rows
          .map(
            (r, i) =>
              `<tr class="${account && r.address.toLowerCase() === account.address.toLowerCase() ? "me" : ""}"><td>${i + 1}</td><td>${account && r.address.toLowerCase() === account.address.toLowerCase() ? `<span class="name">${fighterName()}</span> ` : ""}${short(r.address)}</td><td>${r.bestFloor ? `Floor ${r.bestFloor}` : "-"}</td><td>${r.clears}</td><td>${r.wins}W ${r.losses}L</td></tr>`,
          )
          .join("")}</table>`
      : `<div style="padding:16px">No ranked fights yet. Be the first.</div>`;
  } catch (e: any) {
    b.innerHTML = `<div style="padding:16px">⚠ ${e?.message || e}</div>`;
  }
}

// ------------------------------------------------------------------ go
renderWallet();
show("scr-title");
if (!store.get(ONBOARDED_KEY)) openOnboarding();
showPreview(pick);
(window as any).__bloodlock = { stage, THREE };
