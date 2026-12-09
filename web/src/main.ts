import "@fontsource/anton/400.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/800.css";
import "./style.css";
import "./arcade.css";
import * as THREE from "three";
import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";
import { Stage } from "./game/stage";
import { Input } from "./game/input";
import { Pad } from "./game/pad";
import { Fx } from "./game/fx";
import { Match, type MatchResult, type MatchEvent } from "./game/match";
import { Intro } from "./game/menu/intro";
import { Showcase } from "./game/menu/showcase";
import { Hud, moveName } from "./ui/hud";
import { Nav, type Layer } from "./ui/nav";
import { FIGHTERS, FLOORS, bossHp, type FighterDef } from "./data/fighters";
import { COMMITS, START_RAGE } from "./chain/rules";
import { ChainBackend, type OpenMatch, arenaAddresses, leaderboard, LADDER_ABI, VERSUS_ABI, MOVELOG_ABI, type Backend } from "./chain/backend";
import { connectGasless, connectInjected, hasInjected, hasLocalKey, balanceOf, short, SEPOLIA_RPC, SEPOLIA_CHAIN_ID, type Account } from "./chain/wallet";
import { relayerInfo, type RelayerInfo } from "./chain/aa";
import { getFhe } from "./chain/fhe";
import { Room } from "./net/peer";
import { renderPortraits } from "./ui/portraits";

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const params = new URLSearchParams(location.search);
const coarse = matchMedia("(pointer: coarse)");

// ------------------------------------------------------------------ settings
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
  drop: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* private mode */
    }
  },
};
/** a stored integer, clamped (bad or missing values fall back to lo) */
function clampInt(v: string | null, lo: number, hi: number) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}
const NAME_KEY = "bloodlock.name";
const ONBOARDED_KEY = "bloodlock.onboarded";
const opts = {
  gfx: (store.get("bloodlock.gfx") as "auto" | "low" | "high") || "auto",
  volume: Number(store.get("bloodlock.volume") ?? 1),
  touch: (store.get("bloodlock.touch") as "auto" | "on" | "off") || "auto",
  shake: store.get("bloodlock.shake") !== "0",
};

// ------------------------------------------------------------------ boot objects
const stage = new Stage($("#gl"));
stage.scene.add(stage.camera); // the title logo rides on the camera
stage.shakeScale = opts.shake ? 1 : 0;
const input = new Input();
const pad = new Pad();
const hud = new Hud();
const fx = new Fx(stage.scene, stage.camera, $("#fxlayer"));
fx.setVolume(opts.volume);
const nav = new Nav();
const showcase = new Showcase(stage, FIGHTERS);
const intro = new Intro(stage, fx, $("#intro"), stage.lowPower);
if (import.meta.env.DEV) Object.assign(window, { __stage: stage });
input.bindTouch($("#hud"));

nav.onMove = () => fx.uiMove();
nav.onOk = () => fx.uiOk();
nav.onBackSound = () => fx.uiBack();
nav.onDevice = () => applyTouch();
pad.onActive = () => nav.setDevice("pad");
pad.onConnect = (n) => toast(`🎮 ${n || "Controller"} connected`);

/** which part of the front end owns the screen */
let front: "boot" | "gate" | "intro" | "title" | "menu" | "vs" | "match" = "boot";
let paused = false;
let modalOpen = false;
let pauseFrames = 0;
let vsAt = 0;
nav.enabled = () => front !== "match" || paused || modalOpen || !match;
pad.context = () => (front === "match" && match && !paused && !modalOpen && match.phase !== "commit" ? "fight" : "ui");

// the player's choices survive a reload
let net: "practice" | "ranked" = store.get("bloodlock.net") === "ranked" ? "ranked" : "practice";
let account: Account | null = null;
/** every mode plays on-chain through this backend (Practice = unranked, Ranked = counts) */
let chain: ChainBackend | null = null;
let mode: "ladder" | "versus" = "ladder";
let pick = clampInt(store.get("bloodlock.pick"), 0, 3);
let style = clampInt(store.get("bloodlock.style"), 0, 2);
let match: Match | null = null;
let matchSetup: any = null;
let lastResult: { result: MatchResult; setup: any } | null = null;
let room: Room | null = null;
const portraits: Record<number, string> = {};
const vsShots: Record<number, string> = {};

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
function backend(ranked = net === "ranked"): ChainBackend {
  ensureGasless();
  if (!chain) throw new Error("The BLOODLOCK contracts are not deployed in this build");
  chain.ranked = ranked;
  return chain;
}
const explorer = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;
const fighterName = () => store.get(NAME_KEY) || "FIGHTER";

// ------------------------------------------------------------------ main loop
let last = performance.now();
let clock = 0;
function frame(now: number) {
  requestAnimationFrame(frame); // first: an exception below must never stop the loop
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  clock += dt;
  try {
    pad.poll(now);
    if (front === "intro") {
      intro.update(dt);
    } else {
      stage.tickAmbient(dt);
      if (match) {
        // fighters exist only once the match has loaded (the VS splash covers the load)
        if (front === "match" && !(paused && freezable())) match.update(dt);
      } else {
        showcase.update(dt);
        if (showcase.view === "title") intro.settle(clock);
      }
    }
    // a frozen pause only needs a couple of frames under the menu; nothing at all is drawn while an
    // opaque screen (boot, the VS splash) covers the canvas — that GPU time goes to loading instead
    if (paused && freezable()) pauseFrames++;
    else pauseFrames = 0;
    const covered = front === "boot" || front === "gate" || (front === "vs" && performance.now() - vsAt > 700);
    if (pauseFrames < 3 && !covered) stage.render();
  } catch (e) {
    console.error(e);
  }
}

window.addEventListener("resize", () => intro.resize(innerWidth / innerHeight));

// ------------------------------------------------------------------ boot → gate → intro → title
function bootProgress(k: number, msg: string) {
  $(".bootbar i").style.transform = `scaleX(${k})`;
  $(".boottxt").textContent = msg;
}

async function boot() {
  requestAnimationFrame(frame);
  bootProgress(0.08, "FORGING THE ARENA");
  fx.prewarm();
  // compile the logo against the arena's lights too (it lives on the camera for the title)
  stage.camera.add(intro.logo);
  intro.logo.position.set(0, 0, -30);
  await stage.prewarm();
  bootProgress(0.4, "TUNING FOR THIS DEVICE");
  await new Promise((r) => requestAnimationFrame(r));
  stage.calibrate();
  intro.scene.add(intro.logo);
  intro.logo.position.set(0, 0, 0);
  intro.logo.scale.setScalar(1);
  bootProgress(0.62, "SEALING THE LOCK");
  intro.resize(innerWidth / innerHeight);
  await intro.prewarm();
  bootProgress(0.8, "SUMMONING FIGHTERS");
  // fighters stream in while the intro plays; the first two are needed by the title
  const first = Promise.all([showcase.get(pick), showcase.get((pick + 1) % FIGHTERS.length)]);
  void first.then(() => showcase.preload()).then(() => idlePortraits());
  if (params.has("nointro")) await first;
  bootProgress(1, "READY");
  fx.unlock();
  await sleep(120);
  if (params.has("nointro")) return toTitle(false);
  if (!fx.audible) await gate();
  playIntro();
}

/** browsers only allow sound after a gesture: one press opens the cabinet (and goes fullscreen on phones) */
function gate() {
  front = "gate";
  const b = $<HTMLButtonElement>(".bootgo");
  b.classList.remove("hidden");
  $(".bootbar").classList.add("hidden");
  $(".boottxt").textContent = "";
  return new Promise<void>((res) => {
    const go = (e: Event) => {
      if (e instanceof KeyboardEvent && ["Tab", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      window.removeEventListener("keydown", go, true);
      window.removeEventListener("pointerdown", go, true);
      fx.unlock();
      if (coarse.matches) void fullscreen(true);
      res();
    };
    window.addEventListener("keydown", go, true);
    window.addEventListener("pointerdown", go, true);
  });
}

function playIntro() {
  front = "intro";
  nav.clear();
  showcase.hide();
  $("#boot").classList.add("out");
  setTimeout(() => $("#boot").classList.add("hidden"), 600);
  $("#title").classList.add("hidden");
  $("#menu").classList.add("hidden");
  intro.scene.add(intro.logo);
  intro.logo.position.set(0, 0, 0);
  intro.logo.scale.setScalar(1);
  intro.logo.rotation.set(0, 0, 0);
  intro.logo.visible = true;
  intro.reset();
  intro.resize(innerWidth / innerHeight);
  stage.post.setView(intro.scene, intro.camera);
  $("#intro").classList.remove("hidden");
  const skip = (e: Event) => {
    if (e instanceof KeyboardEvent && ["Tab", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    intro.skip();
  };
  window.addEventListener("keydown", skip, true);
  window.addEventListener("pointerdown", skip, true);
  intro.onDone = () => {
    window.removeEventListener("keydown", skip, true);
    window.removeEventListener("pointerdown", skip, true);
    toTitle(true);
  };
}

function toTitle(fromIntro: boolean) {
  front = "title";
  $("#boot").classList.add("hidden");
  $("#intro").classList.add("hidden");
  $("#menu").classList.add("hidden");
  stage.post.setView(stage.scene, stage.camera);
  if (fromIntro) stage.impact(0.6, 0.75, "#ffffff");
  showcase.logo = intro.logo;
  showcase.logoBounds = intro.bounds;
  stage.camera.add(intro.logo);
  intro.logo.visible = true;
  stage.snapCamera(new THREE.Vector3(0, 1.45, 8.4), new THREE.Vector3(0, 1.95, 0));
  void showcase.show("title", [pick, (pick + 1) % FIGHTERS.length]);
  $("#title").classList.remove("hidden");
  $(".tapword", $("#title")).textContent = coarse.matches ? "TAP TO START" : nav.device === "pad" ? "PRESS START" : "PRESS ENTER";
  nav.clear();
  nav.push({ root: $("#title"), first: ".press", hints: [["ok", "START"]] });
}

$(".press").addEventListener("click", () => {
  if (front !== "title") return;
  fx.unlock();
  fx.uiSlam();
  stage.impact(0.5, 0.35, "#e5384f");
  if (coarse.matches) void fullscreen(true);
  $("#title").classList.add("hidden");
  if (!store.get(ONBOARDED_KEY)) {
    enterMenu();
    openOnboarding();
  } else enterMenu();
});
// on the title any key starts (arcade cabinets don't care which button)
window.addEventListener("keydown", (e) => {
  if (front === "title" && !modalOpen && !["Tab", "Shift", "Control", "Alt", "Meta", "Enter", "Space", "NumpadEnter"].includes(e.code) && !e.repeat) $(".press").click();
});

async function fullscreen(on: boolean) {
  try {
    if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: "hide" } as any);
    if (!on && document.fullscreenElement) await document.exitFullscreen();
    if (on) await (screen.orientation as any)?.lock?.("landscape");
  } catch {
    /* iOS Safari has no element fullscreen; add-to-home-screen runs fullscreen instead */
  }
}

// ------------------------------------------------------------------ menu screens + history
const history: string[] = [];
const WIDE = new Set(["scr-ladder", "scr-versus", "scr-board", "scr-how", "scr-options"]);

function enterMenu() {
  front = "menu";
  history.length = 0;
  $("#menu").classList.remove("hidden");
  renderProfile();
  go("scr-main");
  if (store.get(ONBOARDED_KEY)) void offerResume();
}

function hintsFor(id: string): [string, string][] {
  if (id === "scr-main") return [["ud", "MOVE"], ["ok", "SELECT"], ["back", "TITLE"]];
  if (id === "scr-select") return [["lr", "CHOOSE"], ["ok", "LOCK IN"], ["back", "BACK"]];
  return [["ok", "SELECT"], ["back", "BACK"]];
}

const lastFocus = new Map<string, HTMLElement>();
function go(id: string, push = true) {
  const curId = history[history.length - 1];
  if (curId && nav.focused && $(`#${curId}`).contains(nav.focused)) lastFocus.set(curId, nav.focused);
  front = "menu";
  $("#menu").classList.remove("hidden");
  $("#title").classList.add("hidden");
  if (push && history[history.length - 1] !== id) history.push(id);
  $$(".screen").forEach((s) => s.classList.toggle("hidden", s.id !== id));
  const el = $(`#${id}`);
  $(".crumb").textContent = el.dataset.title ?? "";
  $("#menu").classList.toggle("wide", WIDE.has(id));
  $("#menu").classList.toggle("sel", id === "scr-select");
  if (id === "scr-select") void showcase.show("select", [pick]);
  else if (id === "scr-result") void showcase.show("result", [pick], { anim: [lastResult?.result.won ? "taunt" : "idle"] });
  else void showcase.show("main", [pick]);
  const first: Record<string, string> = {
    "scr-main": ".mlist button",
    "scr-select": `.tile[data-id="${pick}"]`,
    "scr-ladder": ".go",
    "scr-versus": ".hostbtn",
    "scr-board": ".back",
    "scr-how": ".howtrain",
    "scr-options": ".opt",
    "scr-result": ".again",
  };
  const remembered = !push ? lastFocus.get(id) : undefined;
  const layer: Layer = { root: el, onBack: back, first: remembered && el.contains(remembered) ? remembered : first[id], hints: hintsFor(id) };
  // keep any overlay (onboarding, modal) on top of the new screen
  const top = nav.top();
  if (top && top.root.closest("#menu")) nav.replace(layer);
  else if (top && (top.root.id === "onboard" || top.root.id === "modal")) {
    nav.pop(top.root);
    nav.push(layer);
    nav.push(top);
  } else nav.push(layer);
}

function back() {
  if (front !== "menu") return;
  const cur = history[history.length - 1];
  if (cur === "scr-versus" || cur === "scr-result") {
    room?.close();
    room = null;
  }
  if (cur === "scr-result") {
    history.length = 0;
    return go("scr-main");
  }
  history.pop();
  const prev = history[history.length - 1];
  if (!prev) {
    nav.clear();
    return toTitle(false);
  }
  go(prev, false);
}

$$(".screen .back").forEach((b) => b.addEventListener("click", () => back()));

function renderProfile() {
  $(".pname").textContent = fighterName();
  const pn = $(".pnet");
  pn.textContent = net === "ranked" ? "RANKED · ZAMA" : "PRACTICE";
  pn.classList.toggle("ranked", net === "ranked");
  const nv = $(".netcycle .nv");
  nv.textContent = net === "ranked" ? "RANKED" : "PRACTICE";
  nv.classList.toggle("ranked", net === "ranked");
  $(".netcycle .ns").textContent = net === "ranked" ? "on-chain · counts for the leaderboard" : "on-chain · unranked · same FHE rules";
}

// main menu: descriptions follow the cursor
$$("#scr-main [data-desc]").forEach((b) => b.addEventListener("navfocus", () => ($(".mdesc p").textContent = b.dataset.desc!)));

const netc = $(".netcycle");
const flipNet = () => {
  net = net === "ranked" ? "practice" : "ranked";
  store.set("bloodlock.net", net);
  renderProfile();
  renderWallet();
  fx.uiMove();
};
netc.addEventListener("cycle", flipNet);
netc.addEventListener("click", flipNet);

$$<HTMLButtonElement>("[data-go]").forEach((b) =>
  b.addEventListener("click", () => {
    fx.unlock();
    const g = b.dataset.go!;
    if (g === "ladder" || g === "versus") {
      if (!arenaAddresses()) return toast("The BLOODLOCK contracts are not deployed in this build");
      mode = g;
      openSelect();
    } else if (g === "board") renderBoard();
    else if (g === "how") go("scr-how");
    else if (g === "options") {
      renderOptions();
      go("scr-options");
    } else if (g === "training") void startTraining();
  }),
);
$(".reonboard").addEventListener("click", () => openOnboarding());
$(".howtrain").addEventListener("click", () => void startTraining());

// ------------------------------------------------------------------ wallet / account (unchanged logic)
let relayer: RelayerInfo | null = null;

/** the default account: in-browser key + EIP-7702 smart account, gas paid by the relayer */
function ensureGasless() {
  const addrs = arenaAddresses();
  if (account || !addrs) return;
  account = connectGasless(addrs.account);
  chain = new ChainBackend(account, addrs);
  void relayerInfo().then((r) => {
    relayer = r;
    renderWallet();
  });
}

function renderWallet() {
  const w = $(".wallet");
  const addrs = arenaAddresses();
  if (!addrs) {
    w.innerHTML = `<span>⚠ The BLOODLOCK contracts are not deployed in this build.</span>`;
    return;
  }
  ensureGasless();
  if (!account) return;
  // start downloading + initialising the Zama SDK now, so the first fight doesn't wait for it
  void getFhe(account.network).catch((e) => console.warn("fhe prewarm", e));
  const modeTxt = net === "ranked" ? "RANKED · counts for the ladder + leaderboard" : "PRACTICE · on-chain, unranked";
  const link = (a: string, t: string) => `<a target="_blank" href="https://sepolia.etherscan.io/address/${a}">${t}</a>`;
  if (account.kind === "gasless") {
    const rel = relayer ? `⛽ gas sponsored by ${link(relayer.address, short(relayer.address))}` : `⚠ relayer unreachable — moves can't be sent on-chain right now`;
    w.innerHTML = `<span><b>${fighterName()}</b> · ${link(account.address, short(account.address))} · EIP-7702 smart account · ${modeTxt}</span><span>${rel}</span>` + (hasInjected() ? `<button class="cw">USE MY WALLET</button>` : "");
    w.querySelector(".cw")?.addEventListener("click", () => connectWallet());
    return;
  }
  w.innerHTML = `<span>Wallet ${link(account.address, short(account.address))} · you pay gas · ${modeTxt}</span><span class="bal">…</span><button class="cg">GO GASLESS</button>`;
  w.querySelector(".cg")?.addEventListener("click", () => {
    account = null;
    chain = null;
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
    chain = new ChainBackend(account, arenaAddresses()!);
    toast("Wallet connected — you pay your own gas in this mode");
  } catch (e: any) {
    toast(e?.message || "Could not connect");
  } finally {
    loading(null);
    renderWallet();
  }
}

// ------------------------------------------------------------------ modal (replaces window.confirm)
function ask(title: string, text: string, yes = "CONFIRM", no = "CANCEL") {
  return new Promise<boolean>((res) => {
    const m = $("#modal");
    $(".mh", m).textContent = title;
    $(".mt", m).textContent = text;
    $(".myes", m).textContent = yes;
    $(".mno", m).textContent = no;
    m.classList.remove("hidden");
    modalOpen = true;
    const done = (v: boolean) => {
      m.classList.add("hidden");
      modalOpen = false;
      $(".myes", m).onclick = $(".mno", m).onclick = null;
      nav.pop(m);
      res(v);
    };
    $(".myes", m).onclick = () => done(true);
    $(".mno", m).onclick = () => done(false);
    nav.push({ root: m, onBack: () => done(false), first: ".mno" });
  });
}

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
      chain = new ChainBackend(acc, addrs);
    }
    $(".obaddr").textContent = acc.address;
    const inp = $<HTMLInputElement>(".obname input");
    inp.value = store.get(NAME_KEY) ?? "";
  }
  if (n === 4) $(".obwho").textContent = fighterName();
  nav.refresh(n === 1 ? ".obname input" : `.obpage[data-step="${n}"] .primary`);
}
function openOnboarding() {
  $("#onboard").classList.remove("hidden");
  $(".obpage[data-step='1'] p b").textContent = hasLocalKey() ? "already in this browser" : "inside this browser";
  nav.push({ root: $("#onboard"), onBack: () => (obStep > 0 ? obGo(obStep - 1) : closeOnboarding()), hints: [["ok", "NEXT"], ["back", "BACK"]] });
  obGo(0);
}
function closeOnboarding() {
  $("#onboard").classList.add("hidden");
  store.set(ONBOARDED_KEY, "1");
  nav.pop($("#onboard"));
  renderWallet();
  renderProfile();
  if (front !== "menu") enterMenu();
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
$(".obname input").dataset.enter = ".obpage[data-step='1'] .obnext";

// ------------------------------------------------------------------ character select
let cursor = pick;
let lastPointer = "mouse";
window.addEventListener("pointerdown", (e) => (lastPointer = e.pointerType), true);

function openSelect() {
  cursor = pick;
  renderGrid();
  $(".stylestep").classList.add("hidden");
  showFighterInfo(pick, false);
  const rv = $(".rival");
  if (mode === "ladder") {
    $(".rt", rv).textContent = "SEALED OPPONENT";
    $(".rs", rv).textContent = net === "ranked" ? "Every boss move is drawn from on-chain encrypted randomness." : "Practice run: same FHE-random bosses, nothing counts.";
  } else {
    $(".rt", rv).textContent = "YOUR RIVAL";
    $(".rs", rv).textContent = "Picks their fighter in the lobby. Neither of you sees the other's Hidden Style.";
  }
  go("scr-select");
}

function renderGrid() {
  const g = $(".grid");
  g.innerHTML =
    FIGHTERS.map(
      (f) =>
        `<button class="tile" data-id="${f.id}" style="--c:${f.color}"><img alt="" ${portraits[f.id] ? `src="${portraits[f.id]}"` : ""}><div class="ti">${f.name[0]}</div><div class="tn">${f.name.split(" ")[0]}</div></button>`,
    ).join("") + `<button class="tile rnd" data-id="-1"><div class="ti">?</div><div class="tn">RANDOM</div></button>`;
  $$(".tile", g).forEach((el) => {
    el.addEventListener("navfocus", () => {
      const id = Number(el.dataset.id);
      cursor = id;
      if (id >= 0) showFighterInfo(id, true);
      else showRandom();
    });
    el.addEventListener("click", () => {
      const id = Number(el.dataset.id);
      if (lastPointer === "touch" && nav.focused !== el) {
        nav.focus(el);
        return;
      }
      if (lastPointer === "touch" && cursor !== id) {
        cursor = id;
        return;
      }
      lockIn(id);
    });
  });
}

let infoFor = -2;
function showFighterInfo(id: number, animate: boolean) {
  if (infoFor === id) return;
  infoFor = id;
  const f = FIGHTERS[id];
  const sn = $(".selname");
  sn.style.setProperty("--c", f.color);
  $(".sn", sn).textContent = f.name;
  $(".st", sn).textContent = `${f.title} · ${f.origin}`.toUpperCase();
  if (animate) {
    sn.classList.remove("pop");
    void sn.offsetWidth;
    sn.classList.add("pop");
  }
  const si = $(".selinfo");
  si.style.setProperty("--c", f.color);
  $(".sb", si).textContent = f.bio;
  $(".spd", si).style.transform = `scaleX(${Math.min(1, f.speed / 3)})`;
  $(".pwr", si).style.transform = `scaleX(${Math.min(1, f.power / 1.35)})`;
  $(".smv", si).textContent = `${f.moves.light} · ${f.moves.heavy} · ${f.moves.kick} · ${f.moves.special}`;
  $(".spw", si).textContent = `${f.powers[0].name} · ${f.powers[1].name}`;
  $(".sfn", si).textContent = f.finisher;
  void showcase.show("select", [id]);
}
function showRandom() {
  infoFor = -1;
  const sn = $(".selname");
  sn.style.setProperty("--c", "#cfc4bf");
  $(".sn", sn).textContent = "RANDOM";
  $(".st", sn).textContent = "LET THE LOCK DECIDE";
}

function lockIn(id: number) {
  if (id < 0) id = Math.floor(Math.random() * FIGHTERS.length);
  pick = id;
  store.set("bloodlock.pick", String(id));
  cursor = id;
  showFighterInfo(id, true);
  fx.uiSlam();
  stage.impact(0.45, 0.3, FIGHTERS[id].color);
  stage.addShake(0.12);
  $$(".tile").forEach((t) => t.classList.toggle("locked", Number(t.dataset.id) === id));
  void showcase.show("select", [id]).then(() => showcase.pose("select", "stance"));
  setTimeout(openStyleStep, 750);
}
$(".pickgo").addEventListener("click", () => lockIn(cursor));

function openStyleStep() {
  if (history[history.length - 1] !== "scr-select") return;
  const st = $(".stylestep");
  st.classList.remove("hidden");
  $$("[data-style]").forEach((b) => b.classList.toggle("on", Number(b.dataset.style) === style));
  nav.push({ root: st, onBack: closeStyleStep, first: `[data-style="${style}"]`, hints: [["lr", "STYLE"], ["ok", "SEAL"], ["back", "BACK"]] });
}
function closeStyleStep() {
  $(".stylestep").classList.add("hidden");
  nav.pop($(".stylestep"));
}
$(".sback").addEventListener("click", closeStyleStep);
$$("[data-style]").forEach((b) =>
  b.addEventListener("click", () => {
    style = Number(b.dataset.style);
    store.set("bloodlock.style", String(style));
    $$("[data-style]").forEach((x) => x.classList.toggle("on", x === b));
    nav.focus($(".stylestep .go"), false);
  }),
);
$(".go", $(".stylestep")).addEventListener("click", async () => {
  closeStyleStep();
  if (mode === "ladder") {
    await renderTower();
    go("scr-ladder");
  } else {
    $(".vsstatus").innerHTML = "";
    go("scr-versus");
  }
});

// ------------------------------------------------------------------ ladder
let towerFloor = 0;
async function renderTower() {
  let floor = 0;
  try {
    floor = await backend().ladderFloor();
  } catch {
    /* offline */
  }
  towerFloor = floor;
  $(".tower").innerHTML = FLOORS.map((_, i) => {
    const boss = FIGHTERS[i % 4];
    return `<div class="floor ${i === floor ? "cur" : i < floor ? "done" : "locked"}" style="--c:${boss.color}"><div class="med"><img alt="" ${portraits[boss.id] ? `src="${portraits[boss.id]}"` : ""}></div><div class="fl">FLOOR ${i + 1}</div></div>`;
  }).join("");
  const boss = FIGHTERS[floor % 4];
  $(".floorinfo").innerHTML = `<div class="fn">${FLOORS[floor].toUpperCase()}</div><div class="fb" style="color:${boss.color}">${boss.name} · ${bossHp(floor)} HP</div><p>${
    net === "ranked" ? "Ranked: the boss draws every Secret Commit from FHE randomness on Sepolia. Nobody can know it." : "Practice: the same on-chain FHE fight, unranked. Lose once and the run starts over."
  }</p>`;
  $(".go", $("#scr-ladder")).textContent = `ENTER FLOOR ${floor + 1}`;
}
$(".go", $("#scr-ladder")).addEventListener("click", startLadder);

/** the confirm shown before a leftover Ranked match is forfeited (that ends the ladder run) */
const confirmForfeit = (id: string) => {
  loading(null);
  return ask("UNFINISHED RANKED MATCH", `Match #${id} is still open on-chain. Forfeit it? That ends your ladder run.`, "FORFEIT", "KEEP IT");
};

async function startLadder() {
  try {
    const be = backend();
    loading("Checking the chain…");
    if (!(await be.clearStale("ladder", confirmForfeit, (m) => loading(m)))) return loading(null);
    loading("Sealing your Hidden Style on Zama…");
    const st = await be.startLadder(pick, style, (m) => loading(m));
    loading(null);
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
      tags: [fighterName(), be.kind === "ranked" ? "FHE-RANDOM BOSS" : "FHE-RANDOM BOSS · PRACTICE"] as [string, string],
    };
    await runMatch(setup);
  } catch (e: any) {
    console.error(e);
    loading(null);
    toast(e?.shortMessage || e?.message || "Something went wrong");
  }
}

// ------------------------------------------------------------------ versus
$(".code").addEventListener("input", (e) => {
  const i = e.target as HTMLInputElement;
  i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});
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
  let matchId: string;
  // a versus match left over from an earlier session (closing it never touches your ladder run)
  await be.clearStale("versus", () => true, (m) => (st.textContent = m));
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
  const defs = mySide === 0 ? [FIGHTERS[pick], FIGHTERS[hello.fighter]] : [FIGHTERS[hello.fighter], FIGHTERS[pick]];
  const rival = hello.name || (hello.address ? short(hello.address) : "RIVAL");
  const tags: [string, string] = mySide === 0 ? [fighterName(), rival] : [rival, fighterName()];
  await runMatch({ mode: "pvp", backend: be, defs, mySide, matchId: Promise.resolve(matchId), maxHp: [100, 100], style, room: r, tags });
}

// ------------------------------------------------------------------ VS screen
async function vsScreen(defs: [FighterDef, FighterDef], tags: [string, string], foot: string) {
  const el = $("#vs");
  if (!el.querySelector(".flash")) el.insertAdjacentHTML("beforeend", `<div class="flash"></div>`);
  $$(".vsside", el).forEach((side, i) => {
    const d = defs[i];
    side.style.setProperty("--c", d.color);
    const img = $<HTMLImageElement>("img", side);
    const src = vsShots[d.id] || portraits[d.id] || "";
    if (src) img.src = src;
    else img.removeAttribute("src");
    $("b", side).textContent = d.name;
    $("small", side).textContent = d.title.toUpperCase();
    $("em", side).textContent = tags[i];
  });
  $(".vsfoot", el).textContent = foot;
  el.classList.remove("hidden", "go", "out");
  void el.offsetWidth;
  el.classList.add("go");
  front = "vs";
  vsAt = performance.now();
  fx.uiWhoosh(true);
  setTimeout(() => {
    fx.uiSlam();
    fx.uiClank();
  }, 430);
  await sleep(2700);
}
function hideVs() {
  const el = $("#vs");
  el.classList.add("out");
  setTimeout(() => el.classList.add("hidden"), 380);
}

// ------------------------------------------------------------------ match lifecycle
function freezable() {
  return !!match && matchSetup?.mode !== "pvp";
}

async function runMatch(setup: any, onMatch?: (m: Match) => void) {
  nav.clear();
  showcase.hide();
  $("#menu").classList.add("hidden");
  $("#title").classList.add("hidden");
  const be: Backend = setup.backend;
  const m = new Match(setup, stage, input, fx, hud);
  match = m;
  matchSetup = setup;
  paused = false;
  if (import.meta.env.DEV) Object.assign(window, { __match: m });
  be.onTx = (e) => hud.chain(e, account?.kind === "gasless");
  const foot =
    setup.mode === "ladder"
      ? `${FLOORS[setup.floor].toUpperCase()} · ${be.kind === "ranked" ? "RANKED" : "PRACTICE"} · ZAMA FHE`
      : setup.mode === "pvp"
        ? `VERSUS · ${be.kind === "ranked" ? "RANKED" : "PRACTICE"} · ZAMA FHE`
        : "TRAINING ROOM";
  try {
    if (setup.mode === "training") {
      loading("Opening the training room…");
      await m.load();
    } else await Promise.all([vsScreen(setup.defs, setup.tags, foot), m.load()]);
  } catch (e) {
    loading(null);
    hideVs();
    m.dispose();
    match = null;
    enterMenu();
    throw e;
  }
  loading(null);
  hideVs();
  front = "match";
  applyTouch();
  onMatch?.(m);
  const saver = setup.mode === "pvp" ? 0 : window.setInterval(() => saveSession(m, setup), 2000);
  const result = await m.start();
  clearInterval(saver);
  store.drop(SESSION_KEY);
  be.onTx = undefined;
  await sleep(400);
  closePause();
  m.dispose();
  match = null;
  matchSetup = null;
  front = "menu";
  if (setup.mode === "training") {
    // the training room is an unranked on-chain match: close it in the background
    (be as ChainBackend).closeInBackground(setup.matchId);
    enterMenu();
    toast(result.note === "Training complete" ? "Training complete — you're ready for the ladder" : "Training closed", 3200);
    return;
  }
  lastResult = { result, setup };
  await renderResult();
}

// ------------------------------------------------------------------ reload safety
/**
 * A page reload must not lose a fight. Rounds, Commits and results already live on-chain; this browser keeps the
 * private parts (Rage, the Commit log, the Hidden Style) every 2 s. On the next visit an unfinished ladder match
 * is offered back: it continues from the last completed round.
 */
const SESSION_KEY = "bloodlock.session";
interface Session {
  id: string;
  mode: "ladder" | "training";
  style: number;
  snap: ReturnType<Match["snapshot"]>;
}
function saveSession(m: Match, setup: any) {
  if (!m.id || m.phase === "over") return;
  const s: Session = { id: m.id, mode: setup.mode, style: setup.style, snap: m.snapshot() };
  store.set(SESSION_KEY, JSON.stringify(s));
}
function loadSession(): Session | null {
  try {
    return JSON.parse(store.get(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}
// a reload in the middle of a fight asks first (the match itself is safe either way)
window.addEventListener("beforeunload", (e) => {
  if (front === "match" && match && match.phase !== "over") {
    if (matchSetup && matchSetup.mode !== "pvp") saveSession(match, matchSetup);
    e.preventDefault();
    e.returnValue = "";
  }
});

let resumeChecked = false;
/** once per visit, on reaching the menu: pick an interrupted ladder match back up */
async function offerResume() {
  if (resumeChecked || !arenaAddresses()) return;
  resumeChecked = true;
  let open: OpenMatch | null = null;
  try {
    ensureGasless();
    if (!chain) return;
    open = await chain.openLadderMatch();
  } catch (e) {
    return console.warn("resume check", e);
  }
  const saved = loadSession();
  if (!open) return store.drop(SESSION_KEY);
  const mine = saved && saved.id === open.id ? saved : null;
  if (mine?.mode === "training") {
    // an interrupted training room just gets closed
    chain!.ranked = false;
    chain!.closeInBackground(Promise.resolve(open.id));
    return store.drop(SESSION_KEY);
  }
  if (front !== "menu" || match) return;
  const ok = await ask(
    "UNFINISHED FIGHT",
    `${open.ranked ? "Ranked" : "Practice"} · ${FLOORS[open.floor]} · rounds ${open.wins[0]}–${open.wins[1]}. The match is still open on-chain — resume from round ${open.round + 1}?`,
    "RESUME",
    "LATER",
  );
  if (ok) void resumeLadder(open, mine);
}

async function resumeLadder(open: OpenMatch, saved: Session | null) {
  try {
    const be = backend(open.ranked);
    be.useLadder();
    net = open.ranked ? "ranked" : "practice";
    store.set("bloodlock.net", net);
    renderProfile();
    if (open.resolving) {
      loading("Finishing the last Secret Commit…");
      await be.settlePending(open.id, (m) => loading(m));
    }
    loading(null);
    pick = open.fighter;
    const snap = saved?.snap;
    // rounds and Commits come from the chain; Rage and the Commit log from this browser (if it saved them)
    const resume = {
      round: open.round + 1,
      wins: open.wins,
      commitsLeft: [COMMITS - open.commits[0], COMMITS - open.commits[1]] as [number, number],
      rage: snap?.rage ?? ([START_RAGE, START_RAGE] as [number, number]),
      log: snap?.log ?? [],
    };
    await runMatch({
      mode: "ladder" as const,
      backend: be,
      defs: [FIGHTERS[open.fighter], FIGHTERS[open.bossFighter]],
      mySide: 0 as const,
      matchId: Promise.resolve(open.id),
      maxHp: [100, open.bossHp] as [number, number],
      floor: open.floor,
      floorName: FLOORS[open.floor],
      style: saved?.style ?? style,
      tags: [fighterName(), open.ranked ? "FHE-RANDOM BOSS" : "FHE-RANDOM BOSS · PRACTICE"] as [string, string],
      resume,
    });
  } catch (e: any) {
    console.error(e);
    loading(null);
    toast(e?.shortMessage || e?.message || "Could not resume the match");
  }
}

// ------------------------------------------------------------------ pause
function openPause() {
  if (!match || paused || front !== "match" || match.phase === "over" || match.phase === "commit" || match.phase === "roundEnd") return;
  paused = true;
  input.releaseAll();
  input.enabled = false;
  const p = $("#pause");
  const pvp = matchSetup?.mode === "pvp";
  const training = matchSetup?.mode === "training";
  $(".pnote", p).textContent = pvp ? "Online match — the fight keeps running" : training ? "Training room" : matchSetup?.floorName ?? "";
  $(".pquit", p).textContent = training ? "END TRAINING" : matchSetup?.mode === "ladder" ? "FORFEIT RUN" : "FORFEIT MATCH";
  $(".movelist", p).classList.add("hidden");
  p.classList.remove("hidden");
  nav.push({
    root: p,
    onBack: () => {
      const ml = $(".movelist", p);
      if (!ml.classList.contains("hidden")) {
        ml.classList.add("hidden");
        nav.refresh(".pmoves");
      } else closePause();
    },
    first: ".presume",
    hints: [["ok", "SELECT"], ["back", "RESUME"]],
  });
  fx.uiBack();
}
function closePause() {
  if (!paused) return;
  paused = false;
  input.enabled = true;
  input.releaseAll();
  $("#pause").classList.add("hidden");
  nav.pop($("#pause"));
}
$(".presume").addEventListener("click", closePause);
$(".pmoves").addEventListener("click", () => {
  const ml = $(".movelist");
  const f = match?.me.def;
  if (!f) return;
  ml.innerHTML = [
    [`<kbd>J</kbd> jab`, f.moves.light],
    [`<kbd>K</kbd> cross`, f.moves.heavy],
    [`<kbd>L</kbd> kick`, f.moves.kick],
    [`<kbd>U</kbd> uppercut`, f.moves.special],
    [`<kbd>I</kbd> power 1`, f.powers[0].name],
    [`<kbd>O</kbd> power 2`, f.powers[1].name],
    [`<kbd>SPACE</kbd> full meter`, "SECRET COMMIT"],
    [`finisher`, f.finisher],
  ]
    .map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`)
    .join("");
  ml.classList.toggle("hidden");
  nav.refresh(ml.classList.contains("hidden") ? ".pmoves" : ml);
});
$(".popts").addEventListener("click", () => {
  // options are global; jump there after the match would be confusing, so just cycle the most useful ones inline
  toast(`Sound ${opts.volume > 0 ? "OFF" : "ON"}`);
  cycleOpt("sound", opts.volume > 0 ? 99 : 1);
});
$(".pquit").addEventListener("click", async () => {
  const m = match;
  if (!m) return;
  if (matchSetup?.mode === "training") {
    closePause();
    return m.finishTraining();
  }
  if (!(await ask("FORFEIT?", matchSetup?.mode === "ladder" ? "Your ladder run ends here. Permadeath — next run starts on Floor 1." : "Your rival takes the match.", "FORFEIT", "KEEP FIGHTING"))) return;
  closePause();
  await m.forfeit();
});
$(".pausebtn").addEventListener("click", () => openPause());
$(".tskip").addEventListener("click", () => match?.finishTraining());
window.addEventListener("keydown", (e) => {
  if ((e.code === "Escape" || e.code === "KeyP") && !e.defaultPrevented && front === "match" && !paused && !modalOpen && !e.repeat) openPause();
});
// a phone turned to portrait mid-fight pauses (the rotate prompt covers the screen)
const portrait = matchMedia("(orientation: portrait)");
portrait.addEventListener("change", () => {
  if (portrait.matches && coarse.matches && front === "match") openPause();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && front === "match") openPause();
});

// ------------------------------------------------------------------ training room
async function startTraining() {
  fx.unlock();
  let be: ChainBackend;
  let matchId: Promise<string>;
  try {
    be = backend(false);
    loading("Checking the chain…");
    if (!(await be.clearStale("ladder", confirmForfeit, (m) => loading(m)))) return loading(null);
    loading("Opening the training room on-chain…");
    ({ matchId } = await be.startTraining(pick, style, (m) => loading(m)));
  } catch (e: any) {
    console.error(e);
    loading(null);
    return toast(e?.shortMessage || e?.message || "Could not open the training room");
  }
  const dummy = (pick + 1) % FIGHTERS.length;
  const steps: { text: () => string; setup?: (m: Match) => void; done: (e: MatchEvent) => boolean }[] = [
    { text: () => (touchOn() ? "Slide the left <b>stick</b> to walk" : "Walk with <kbd>A</kbd> / <kbd>D</kbd>"), done: (e) => e.e === "walk" && e.dist > 2 },
    { text: () => `Close in and <b>jab</b> — ${k("J", "JAB")}`, done: (e) => e.e === "land" && e.kind === "light" && !e.blocked },
    { text: () => `Throw a <b>cross</b> — ${k("K", "CROSS")}`, done: (e) => e.e === "land" && e.kind === "heavy" && !e.blocked },
    { text: () => `Land a <b>kick</b> — ${k("L", "KICK")}`, done: (e) => e.e === "land" && e.kind === "kick" && !e.blocked },
    { text: () => `Launch them with an <b>uppercut</b> — ${k("U", "UPPER")}`, done: (e) => e.e === "land" && e.kind === "upper" && !e.blocked },
    {
      text: () => `Here it comes — hold ${touchOn() ? "<b>BLOCK</b>" : "<kbd>S</kbd>"} to <b>block</b>`,
      setup: (m) => m.ai && (m.ai.drill = "attack"),
      done: (e) => e.e === "blocked",
    },
    {
      text: () => `Power one: <b>${FIGHTERS[pick].powers[0].name}</b> — ${k("I", "P1")}`,
      setup: (m) => m.ai && (m.ai.drill = ""),
      done: (e) => e.e === "cast" && e.kind === "p1",
    },
    { text: () => `Power two: <b>${FIGHTERS[pick].powers[1].name}</b> — ${k("O", "P2")}`, done: (e) => e.e === "cast" && e.kind === "p2" },
    {
      text: () => `Your meter is full. Press ${k("SPACE", "🔒")} for a <b>Secret Commit</b>: pick a style, set a Rage bet, SEAL`,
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
    backend: be,
    defs: [FIGHTERS[pick], FIGHTERS[dummy]],
    mySide: 0 as const,
    matchId,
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
      setTimeout(
        () => {
          if (match !== m) return;
          steps[i].setup?.(m);
          showStep();
        },
        e.e === "commitDone" ? 2200 : 500,
      );
    };
  }).catch((e) => {
    console.error(e);
    toast(e?.message || "Could not open the training room");
  });
}
/** a control named for the device in hand */
function k(key: string, touchLabel: string) {
  if (touchOn()) return `<b>${touchLabel}</b>`;
  if (nav.device === "pad") {
    const m: Record<string, string> = { J: "X", K: "Y", L: "A", U: "B", I: "LB", O: "RB", SPACE: "RT" };
    return `<kbd>${m[key] ?? key}</kbd>`;
  }
  return `<kbd>${key}</kbd>`;
}

// ------------------------------------------------------------------ results
async function renderResult() {
  const { result, setup } = lastResult!;
  go("scr-result");
  const t = $(".resulttitle");
  t.textContent = result.draw ? "DRAW" : result.won ? "VICTORY" : "DEFEAT";
  t.className = `resulttitle ${result.won ? "win" : "lose"}`;
  if (result.won) fx.uiSlam();
  let sub = "";
  const practice = setup.backend.kind === "practice";
  if (setup.mode === "ladder") {
    sub = result.won
      ? setup.floor >= 7
        ? practice
          ? "THE LOCK IS BROKEN — in Practice. Switch to Ranked to put a run on the leaderboard."
          : "THE LOCK IS BROKEN. Ladder cleared — your run is on the leaderboard."
        : `${FLOORS[setup.floor]} cleared. The next floor is waiting.`
      : practice
        ? `Your practice run ends on ${FLOORS[setup.floor]}. Back to Floor 1 — your Ranked run is untouched.`
        : `Your run ends on ${FLOORS[setup.floor]}. Permadeath — start again from Floor 1.`;
  } else sub = result.note ?? (result.won ? "Your rival's seal broke first." : "Outsealed. Run it back.");
  if (practice) sub += ` <span style="opacity:.7">· PRACTICE: played on-chain, unranked</span>`;
  const me = setup.mySide as 0 | 1;
  $(".resultsub").innerHTML =
    `<div class="resultrounds"><span class="${result.won ? "w" : "l"}">ROUNDS ${result.wins[me]} – ${result.wins[1 - me]}</span><span>SECRET COMMITS ${result.commits.length}</span>${
      result.txs.length || (chain?.hashes.length ?? 0) ? `<span>⛓ ${setup.backend.hashes?.length ?? result.txs.length} TX</span>` : ""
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
  if (setup.backend.revealHistory && result.matchId && rows.length) {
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
  if (!lastResult) return enterMenu();
  if (lastResult.setup.mode === "ladder") {
    await renderTower();
    history.length = 0;
    history.push("scr-main");
    go("scr-ladder");
  } else {
    room?.close();
    room = null;
    enterMenu();
  }
});
$(".home").addEventListener("click", () => {
  room?.close();
  room = null;
  enterMenu();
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
  go("scr-board");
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

// ------------------------------------------------------------------ options
const VOLS = [1, 0.7, 0.4, 0];
const OPT = {
  gfx: { vals: ["auto", "low", "high"], label: (v: string) => v.toUpperCase(), note: (v: string) => (v === "auto" ? "Adapts resolution, shadows and bloom to keep 60 fps" : v === "low" ? "Fastest — for older phones" : "Sharpest — for strong GPUs") },
  sound: { vals: VOLS.map(String), label: (v: string) => (Number(v) ? `${Math.round(Number(v) * 100)}%` : "OFF"), note: () => "Effects and music volume" },
  touch: { vals: ["auto", "on", "off"], label: (v: string) => v.toUpperCase(), note: (v: string) => (v === "auto" ? "Shown on touch screens" : v === "on" ? "Always show the on-screen pad" : "Never show it") },
  shake: { vals: ["1", "0"], label: (v: string) => (v === "1" ? "ON" : "OFF"), note: () => "Camera shake on heavy hits" },
};
function optValue(k: keyof typeof OPT) {
  return k === "gfx" ? opts.gfx : k === "sound" ? String(opts.volume) : k === "touch" ? opts.touch : opts.shake ? "1" : "0";
}
function renderOptions() {
  $$<HTMLElement>(".opt").forEach((el) => {
    const k = el.dataset.opt as keyof typeof OPT;
    const v = optValue(k);
    $("b", el).textContent = OPT[k].label(v);
    $("small", el).textContent = OPT[k].note(v);
  });
}
function cycleOpt(k: keyof typeof OPT, dir: number) {
  const vals = OPT[k].vals;
  const cur = vals.indexOf(optValue(k));
  const v = dir === 99 ? vals[vals.length - 1] : vals[(cur + dir + vals.length) % vals.length];
  if (k === "gfx") {
    opts.gfx = v as any;
    store.set("bloodlock.gfx", v);
    stage.setGfx(opts.gfx);
  } else if (k === "sound") {
    opts.volume = Number(v);
    store.set("bloodlock.volume", v);
    fx.setVolume(opts.volume);
    fx.uiOk();
  } else if (k === "touch") {
    opts.touch = v as any;
    store.set("bloodlock.touch", v);
    applyTouch();
  } else {
    opts.shake = v === "1";
    store.set("bloodlock.shake", v);
    stage.shakeScale = opts.shake ? 1 : 0;
  }
  renderOptions();
}
$$<HTMLElement>(".opt").forEach((el) => {
  const k = el.dataset.opt as keyof typeof OPT;
  el.addEventListener("cycle", (e) => cycleOpt(k, (e as CustomEvent).detail));
  el.addEventListener("click", (e) => {
    const arr = (e.target as HTMLElement).closest(".arr");
    cycleOpt(k, arr && arr === el.querySelector(".arr") ? -1 : 1);
  });
});
$$<HTMLElement>(".optbtn").forEach((b) =>
  b.addEventListener("click", () => {
    const a = b.dataset.act;
    if (a === "fullscreen") void fullscreen(!document.fullscreenElement);
    else if (a === "intro") {
      $("#menu").classList.add("hidden");
      playIntro();
    } else if (a === "onboard") openOnboarding();
  }),
);

function touchOn() {
  return opts.touch === "on" || (opts.touch === "auto" && (coarse.matches || nav.device === "touch"));
}
function applyTouch() {
  document.body.classList.toggle("touchpad", touchOn());
}
coarse.addEventListener("change", applyTouch);

// ------------------------------------------------------------------ portraits (after the intro, off the critical path)
let portraitsStarted = false;
async function idlePortraits() {
  if (portraitsStarted) return;
  portraitsStarted = true;
  while (front === "intro" || front === "boot" || front === "gate" || match) await sleep(500);
  try {
    await renderPortraits(FIGHTERS, stage.arena.env, (id, url, vs) => {
      portraits[id] = url;
      vsShots[id] = vs;
      $$<HTMLImageElement>(`.tile[data-id="${id}"] img`).forEach((img) => (img.src = url));
    });
  } catch (e) {
    console.warn("portraits", e);
  }
}

// ------------------------------------------------------------------ go
applyTouch();
renderWallet();
renderProfile();
(window as any).__bloodlock = { stage, THREE };
(window as any).__bl = {
  state: () => ({ front, paused, modal: modalOpen, screen: history[history.length - 1], phase: match?.phase, focus: nav.focused?.className, tier: stage.tier, introT: intro.t }),
  nav,
  match: () => match,
  portraits: () => Object.keys(portraits).length,
};
void boot();
