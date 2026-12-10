import "@fontsource/anton/400.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/800.css";
import "./style.css";
import "./arcade.css";
import "./street.css";
import * as THREE from "three";
import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";
import { Stage, type ArenaId } from "./game/stage";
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
import { prewarmFhe } from "./chain/fhe";
import { Economy, economyAddresses, type Challenge } from "./chain/economy";
import { WorldClient, worldAddresses } from "./chain/world";
import { AfterDark } from "./ui/afterdark";
import { ICON } from "./ui/icons";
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
const afterDark = new AfterDark({
  stage,
  showcase,
  input,
  nav,
  fx,
  toast: (m, ms) => toast(m, ms),
  ask: (t, x, y, n) => ask(t, x, y, n),
  world: () => world,
  econ: () => econ,
  pick: () => pick,
  fight: (npc) => streetFight(npc),
  exit: () => exitStreet(),
});
const intro = new Intro(stage, fx, $("#intro"), stage.lowPower);
if (import.meta.env.DEV) Object.assign(window, { __stage: stage });
input.bindTouch($("#hud"));

nav.onMove = () => fx.uiMove();
nav.onOk = () => fx.uiOk();
nav.onBackSound = () => fx.uiBack();
nav.onDevice = () => applyTouch();
pad.onActive = () => nav.setDevice("pad");
pad.onConnect = (n) => toast(`${n || "Controller"} connected`);

/** which part of the front end owns the screen */
let front: "boot" | "gate" | "intro" | "title" | "menu" | "vs" | "match" | "street" = "boot";
let paused = false;
let modalOpen = false;
let pauseFrames = 0;
let vsAt = 0;
nav.enabled = () => (front === "street" ? afterDark.panelOpen || modalOpen : front !== "match" || paused || modalOpen || !match);
pad.context = () =>
  front === "street" ? (afterDark.panelOpen || modalOpen ? "ui" : "street") : front === "match" && match && !paused && !modalOpen && match.phase !== "commit" ? "fight" : "ui";

// the player's choices survive a reload
let net: "practice" | "ranked" = store.get("bloodlock.net") === "ranked" ? "ranked" : "practice";
let account: Account | null = null;
/** every mode plays on-chain through this backend (Practice = unranked, Ranked = counts) */
let chain: ChainBackend | null = null;
/** cBLOOD (ERC-7984), the vault and the lobby: created with the account */
let econ: Economy | null = null;
/** AFTER DARK: the street district (BloodlockWorld / Crews / Auction): created with the economy */
let world: WorldClient | null = null;
let mode: "ladder" | "versus" = "ladder";
let pick = clampInt(store.get("bloodlock.pick"), 0, 3);
let style = clampInt(store.get("bloodlock.style"), 0, 2);
let match: Match | null = null;
let matchSetup: any = null;
let lastResult: { result: MatchResult; setup: any } | null = null;
let room: Room | null = null;
/** an invite link (?room=CODE): pick a fighter, then join that room */
let pendingRoom = (params.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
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
      } else if (front === "street") {
        afterDark.update(dt);
        fx.update(dt);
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
      window.removeEventListener("pointerup", go, true);
      fx.unlock();
      // fullscreen needs a user activation: for touch that is the finger lifting (pointerup), not pointerdown
      if (coarse.matches) void fullscreen(true);
      res();
    };
    window.addEventListener("keydown", go, true);
    window.addEventListener("pointerup", go, true);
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
  fx.music("menu");
  $("#boot").classList.add("hidden");
  $("#intro").classList.add("hidden");
  $("#menu").classList.add("hidden");
  stage.post.setView(stage.scene, stage.camera);
  void stage.useArena("pit");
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

const FS_KEY = "bloodlock.fullscreen";
const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches || (navigator as any).standalone === true;
const fsElement = () => document.fullscreenElement || (document as any).webkitFullscreenElement;
async function fullscreen(on: boolean) {
  const el: any = document.documentElement;
  try {
    if (on && !fsElement()) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    }
    if (!on && fsElement()) await (document.exitFullscreen?.() ?? (document as any).webkitExitFullscreen?.());
    if (on) await (screen.orientation as any)?.lock?.("landscape");
  } catch {
    /* refused (no activation) or unsupported: the next tap tries again */
  }
  if (!on) store.set(FS_KEY, "off");
  else store.drop(FS_KEY);
}
/** phones: the browser drops fullscreen on app switches and system gestures; the next tap restores it */
if (coarse.matches && !standalone) {
  window.addEventListener(
    "pointerup",
    () => {
      if (front !== "boot" && front !== "gate" && !fsElement() && store.get(FS_KEY) !== "off") void fullscreen(true);
    },
    true,
  );
}
/** iPhone Safari has no page fullscreen at all: a Home Screen app is the only way to lose the browser bars */
async function iosHomeScreenHint() {
  if (!isIOS || standalone || (document.documentElement as any).requestFullscreen || store.get("bloodlock.ioshint")) return;
  store.set("bloodlock.ioshint", "1");
  await ask(
    "PLAY FULL SCREEN",
    "iPhone Safari keeps its bars on web pages. For the full arcade screen: tap Share, then Add to Home Screen, and open BLOODLOCK from your Home Screen.",
    "GOT IT",
    "LATER",
  );
}

// ------------------------------------------------------------------ menu screens + history
const history: string[] = [];
const WIDE = new Set(["scr-ladder", "scr-versus", "scr-board", "scr-how", "scr-options", "scr-duels"]);

function enterMenu() {
  front = "menu";
  history.length = 0;
  $("#menu").classList.remove("hidden");
  renderProfile();
  go("scr-main");
  if (pendingRoom && store.get(ONBOARDED_KEY) && arenaAddresses()) {
    // arrived through an invite link: straight to fighter select, then the room joins itself
    mode = "versus";
    openSelect();
    toast(`Invited to room ${pendingRoom}: pick your fighter`, 4000);
    return;
  }
  if (store.get(ONBOARDED_KEY)) {
    void iosHomeScreenHint().then(() => offerResume());
  }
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
  if (id !== "scr-result") void stage.useArena("pit"); // the results stay in the arena you fought in
  if (id === "scr-select") void showcase.show("select", [pick]);
  else if (id === "scr-result") void showcase.show("result", [pick], { anim: [lastResult?.result.won ? "taunt" : "idle"] });
  else void showcase.show("main", [pick]);
  const first: Record<string, string> = {
    "scr-main": ".mlist button",
    "scr-select": `.tile[data-id="${pick}"]`,
    "scr-ladder": ".go",
    "scr-versus": ".hostbtn",
    "scr-board": ".back",
    "scr-duels": ".duels .primary, .newduel",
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
  if (cur === "scr-select" || cur === "scr-versus") {
    pendingRoom = "";
    leaveDuelMode();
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
    else if (g === "street") void enterStreet();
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
  startEconomy();
  void relayerInfo().then((r) => {
    relayer = r;
    renderWallet();
  });
}

function renderWallet() {
  const w = $(".wallet");
  const addrs = arenaAddresses();
  if (!addrs) {
    w.innerHTML = `<span>${ICON.warn} The BLOODLOCK contracts are not deployed in this build.</span>`;
    return;
  }
  ensureGasless();
  if (!account) return;
  // start downloading + initialising the Zama SDK now, so the first fight doesn't wait for it
  void prewarmFhe().catch((e) => console.warn("fhe prewarm", e));
  const modeTxt = net === "ranked" ? "RANKED · counts for the ladder + leaderboard" : "PRACTICE · on-chain, unranked";
  const link = (a: string, t: string) => `<a target="_blank" href="https://sepolia.etherscan.io/address/${a}">${t}</a>`;
  if (account.kind === "gasless") {
    const rel = relayer ? `${ICON.gas} gas sponsored by ${link(relayer.address, short(relayer.address))}` : `${ICON.warn} relayer unreachable — moves can't be sent on-chain right now`;
    w.innerHTML = `<span><b>${fighterName()}</b> · ${link(account.address, short(account.address))} · EIP-7702 smart account · ${modeTxt}</span><span>${rel}</span>` + (hasInjected() ? `<button class="cw">USE MY WALLET</button>` : "");
    w.querySelector(".cw")?.addEventListener("click", () => connectWallet());
    return;
  }
  w.innerHTML = `<span>Wallet ${link(account.address, short(account.address))} · you pay gas · ${modeTxt}</span><span class="bal">…</span><button class="cg">GO GASLESS</button>`;
  w.querySelector(".cg")?.addEventListener("click", () => {
    account = null;
    chain = null;
    econ = null;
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
    econ = null;
    startEconomy();
    toast("Wallet connected — you pay your own gas in this mode");
  } catch (e: any) {
    toast(e?.message || "Could not connect");
  } finally {
    loading(null);
    renderWallet();
  }
}

// ------------------------------------------------------------------ confidential economy (cBLOOD) + lobby
/**
 * cBLOOD is an ERC-7984 confidential token: the purse in the top bar stays SEALED until the player decrypts it with
 * their own key (Zama user decryption). Names, presence and challenges live in BloodlockLobby.
 */
let inboxFrom = 0;
let inboxBusy = false;
const WAGERS = [0, 10, 25, 50, 100];
let wager = clampInt(store.get("bloodlock.wager"), 0, 100);
if (!WAGERS.includes(wager)) wager = 0;

function startEconomy() {
  const addrs = economyAddresses();
  if (!addrs || !account || !chain || econ) return;
  econ = new Economy(account, chain, addrs);
  const wa = worldAddresses();
  if (wa) world = new WorldClient(account, chain, econ, wa);
  $(".purse").classList.remove("hidden");
  renderPurse();
  void econ.ensureStarter();
  void syncName();
  renderBell();
  void pollInbox();
}

function renderPurse() {
  const b = $(".purse");
  const v = econ?.balance;
  b.classList.toggle("open", v !== null && v !== undefined);
  $(".pv", b).textContent = v === null || v === undefined ? "SEALED" : String(v);
  b.querySelector("i")!.innerHTML = v === null || v === undefined ? ICON.lock : ICON.unlock;
}
$(".purse").addEventListener("click", async () => {
  if (!econ) return;
  const b = $(".purse");
  if (b.classList.contains("busy")) return;
  b.classList.add("busy");
  $(".pv", b).textContent = "DECRYPTING";
  try {
    const v = await econ.readBalance();
    toast(`${v} cBLOOD. Decrypted with your own key: nobody else can read this balance.`, 4200);
  } catch (e: any) {
    console.warn(e);
    toast("Could not decrypt your balance right now");
  } finally {
    b.classList.remove("busy");
    renderPurse();
  }
});

/** keep the on-chain name in step with this browser's (once per change) */
async function syncName() {
  if (!econ) return;
  const name = fighterName();
  if (store.get("bloodlock.name.onchain") === name) return;
  try {
    if ((await econ.lobby.names(econ.address)) !== name) await econ.setName(name);
    store.set("bloodlock.name.onchain", name);
  } catch (e) {
    console.warn("name", e);
  }
}

/** presence: a sponsored ping every few minutes while in the menus */
setInterval(() => {
  if (econ && front === "menu" && !match && document.visibilityState === "visible") void econ.ping();
}, 180_000);

// ------------------------------------------------------------------ challenges (on-chain, persistent)
/**
 * A challenge is a `Challenged` event in BloodlockLobby, carrying a room code. It waits in the rival's inbox
 * (up to a day) until they open the game; accepting is an `Answered` event. Both players then "meet" in the
 * room: whoever gets there first hosts the peer-to-peer link and the other joins, in either order.
 */
type DuelStatus = "pending" | "accepted" | "declined" | "expired" | "cancelled" | "done";
interface Duel {
  id: string;
  me: string;
  dir: "in" | "out";
  peer: string;
  name: string;
  room: string;
  ranked: boolean;
  wager: boolean;
  block: number;
  at: number;
  status: DuelStatus;
  notified?: boolean;
}
const DUELS_KEY = "bloodlock.duels";
const DUEL_TTL = 24 * 3600 * 1000;
let duels: Duel[] = (() => {
  try {
    return JSON.parse(store.get(DUELS_KEY) || "[]");
  } catch {
    return [];
  }
})();
let activeDuel: Duel | null = null;
const myAddr = () => (account?.address || "").toLowerCase();
const myDuels = () => duels.filter((d) => d.me === myAddr());

function saveDuels() {
  const now = Date.now();
  for (const d of duels) if ((d.status === "pending" || d.status === "accepted") && now - d.at > DUEL_TTL) d.status = "expired";
  duels = duels.slice(-60);
  store.set(DUELS_KEY, JSON.stringify(duels));
  renderBell();
  if (history[history.length - 1] === "scr-duels" && front === "menu") renderDuels();
}
/** what needs the player: challenges to answer, and accepted challenges to fight */
const needsMe = () => myDuels().filter((d) => (d.dir === "in" && d.status === "pending") || (d.dir === "out" && d.status === "accepted"));
function renderBell() {
  const n = needsMe().length;
  const show = !!econ;
  $(".bell").classList.toggle("hidden", !show);
  $(".bell").classList.toggle("hot", n > 0);
  $(".bc").textContent = String(n);
  $(".bc").classList.toggle("hidden", n === 0);
  $(".openduels").innerHTML = `${ICON.send} MY CHALLENGES${n ? ` <b class="cnt">${n}</b>` : ""}`;
}

/** the inbox: new challenges to me, and answers to mine (every 10 s outside a fight) */
async function pollInbox() {
  if (!econ || inboxBusy) return;
  inboxBusy = true;
  try {
    const me = myAddr();
    const head = (await econ.blockNumber()) - 2; // a load-balanced RPC node may be a block or two behind
    const FROM = `bloodlock.inbox.${me}`;
    let from = inboxFrom || Number(store.get(FROM) || 0);
    from = Math.max(from, head - 7200); // a day of blocks
    if (from <= head) {
      for (const c of await econ.inbox(from, head)) {
        if (duels.some((d) => d.id === c.tx)) continue;
        duels.push({ id: c.tx, me, dir: "in", peer: c.from, name: "", room: c.room, ranked: c.ranked, wager: c.wager, block: c.block, at: Date.now() - (head - c.block) * 12_000, status: "pending" });
      }
      inboxFrom = head + 1;
      store.set(FROM, String(inboxFrom));
    }
    const waiting = myDuels().filter((d) => d.dir === "out" && d.status === "pending" && d.block);
    if (waiting.length) {
      const ans = await econ.answers(Math.min(...waiting.map((d) => d.block))).catch(() => []);
      for (const d of waiting) {
        const a = ans.filter((x) => x.to.toLowerCase() === d.peer.toLowerCase() && x.block >= d.block).pop();
        if (a) d.status = a.accepted ? "accepted" : "declined";
      }
    }
    const unnamed = myDuels().filter((d) => !d.name);
    if (unnamed.length) {
      const prof = await econ.profiles([...new Set(unnamed.map((d) => d.peer))]).catch(() => new Map());
      for (const d of unnamed) d.name = prof.get(d.peer.toLowerCase())?.name || short(d.peer);
    }
    saveDuels();
    if (!match && !modalOpen && (front === "menu" || front === "title")) await notifyDuels();
  } catch (e) {
    console.warn("inbox", e);
  } finally {
    inboxBusy = false;
  }
}
setInterval(() => void pollInbox(), 10_000);

/** one alert per new event: a challenge arrived, or a rival accepted / declined mine */
async function notifyDuels() {
  const d = myDuels().find((x) => !x.notified && ((x.dir === "in" && x.status === "pending") || (x.dir === "out" && (x.status === "accepted" || x.status === "declined"))));
  if (!d) return;
  d.notified = true;
  saveDuels();
  if (d.dir === "out" && d.status === "declined") return toast(`${d.name} declined your challenge`, 4000);
  if (activeDuel?.id === d.id) return; // already waiting in that room
  fx.uiSlam();
  const what = `${d.ranked ? "Ranked" : "Practice"} duel${d.wager ? " with a sealed cBLOOD wager" : ""}`;
  if (d.dir === "in") {
    const ok = await ask("YOU HAVE BEEN CHALLENGED", `${d.name} challenges you to a ${what}. Accept now, or answer later from CHALLENGES.`, "ACCEPT", "LATER");
    if (ok) acceptDuel(d);
  } else {
    const ok = await ask(`${d.name} ACCEPTED`, `Your ${what} is on. ${d.name} is heading to room ${d.room}. Enter it now?`, "FIGHT", "LATER");
    if (ok) enterDuel(d);
  }
}

function acceptDuel(d: Duel) {
  void econ?.answer(d.peer, true);
  d.status = "accepted";
  d.notified = true;
  saveDuels();
  enterDuel(d);
}
function declineDuel(d: Duel) {
  void econ?.answer(d.peer, false);
  d.status = "declined";
  saveDuels();
  toast(`Declined ${d.name}'s challenge`);
}

/** pick a fighter, then meet the rival in the duel's room */
function enterDuel(d: Duel) {
  if (match) return;
  net = d.ranked ? "ranked" : "practice";
  store.set("bloodlock.net", net);
  renderProfile();
  if (d.wager && !wager) {
    wager = 10;
    store.set("bloodlock.wager", "10");
  }
  activeDuel = d;
  mode = "versus";
  if (front !== "menu") enterMenu();
  openSelect();
  toast(`Pick your fighter for the duel with ${d.name}`, 3600);
}

/** the Versus screen in duel mode: one card, the rendezvous runs by itself */
async function openDuelRoom(d: Duel) {
  const v = $("#scr-versus");
  v.classList.add("duel");
  v.classList.toggle("nowager", !d.wager);
  $(".duelcard").classList.remove("hidden");
  $(".dme", v).textContent = fighterName();
  $(".dthem", v).textContent = d.name;
  $(".dmeta", v).innerHTML = `<span>ROOM <b>${d.room}</b></span><span>${d.ranked ? "RANKED" : "PRACTICE"}</span><span>${d.wager ? `${ICON.coin} SEALED WAGER` : "NO WAGER"}</span>`;
  const set = (t: string, ok = false) => {
    $(".dwt", v).textContent = t;
    $(".duelcard .roomwait").classList.toggle("ok", ok);
  };
  room?.close();
  const r = (room = new Room());
  const waitMsg =
    d.dir === "out" && d.status === "pending"
      ? `Room ${d.room} is open. Waiting for ${d.name} to accept your challenge: they get it the next time they open BLOODLOCK.`
      : `Room ${d.room} is open. Waiting for ${d.name} to enter it…`;
  set("Opening the room…");
  try {
    await r.meet(d.room, () => room !== r, (waiting) => set(waiting ? waitMsg : `${d.name} is in the room: joining…`));
  } catch {
    return;
  }
  if (room !== r) return;
  set(`${d.name} connected`, true);
  fx.uiSlam();
  await versusHandshake(r);
}
function leaveDuelMode() {
  activeDuel = null;
  $("#scr-versus").classList.remove("duel", "nowager");
  $(".duelcard").classList.add("hidden");
}

/** from the leaderboard: the challenge goes on-chain straight away (no room code to pass around) */
async function challengePlayer(address: string, name: string, btn?: HTMLButtonElement) {
  if (!econ) return toast("Your fighter account is still being set up");
  const open = myDuels().find((d) => d.dir === "out" && d.peer.toLowerCase() === address.toLowerCase() && (d.status === "pending" || d.status === "accepted"));
  if (open) {
    const go = await ask("ALREADY CHALLENGED", `You challenged ${name} ${ago(open.at)}. Enter that room now?`, "ENTER ROOM", "BACK");
    if (go) enterDuel(open);
    return;
  }
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${ICON.relay} SENDING…`;
  }
  const d: Duel = { id: `out-${Date.now()}`, me: myAddr(), dir: "out", peer: address, name, room: Room.newCode(), ranked: net === "ranked", wager: wager > 0, block: 0, at: Date.now(), status: "pending" };
  try {
    d.block = await econ.blockNumber();
    await econ.challenge(address, d.room, d.ranked, d.wager);
  } catch (e: any) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${ICON.swords} CHALLENGE`;
    }
    return toast(`Could not send the challenge: ${e?.shortMessage || e?.message || e}`, 4200);
  }
  duels.push(d);
  saveDuels();
  if (btn) btn.innerHTML = `${ICON.check} SENT`;
  fx.uiSlam();
  const go = await ask(
    "CHALLENGE SENT",
    `${name} has been challenged on-chain (${d.ranked ? "Ranked" : "Practice"}${d.wager ? ", sealed wager" : ""}). Your room ${d.room} is ready. Wait in it now, or carry on: you will be alerted when ${name} accepts.`,
    "WAIT IN ROOM",
    "LATER",
  );
  if (go) enterDuel(d);
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

const DUEL_STATUS: Record<DuelStatus, string> = { pending: "WAITING", accepted: "ACCEPTED", declined: "DECLINED", expired: "EXPIRED", cancelled: "CANCELLED", done: "FOUGHT" };
function renderDuels() {
  const list = myDuels().sort((a, b) => b.at - a.at);
  const row = (d: Duel) => {
    const live = d.status === "pending" || d.status === "accepted";
    const acts =
      d.dir === "in"
        ? d.status === "pending"
          ? `<button class="primary" data-da="accept" data-id="${d.id}">${ICON.check} ACCEPT</button><button data-da="decline" data-id="${d.id}">${ICON.cross} DECLINE</button>`
          : d.status === "accepted"
            ? `<button class="primary" data-da="enter" data-id="${d.id}">${ICON.swords} ENTER ROOM</button>`
            : `<button data-da="remove" data-id="${d.id}">REMOVE</button>`
        : live
          ? `<button class="${d.status === "accepted" ? "primary" : ""}" data-da="enter" data-id="${d.id}">${ICON.swords} ${d.status === "accepted" ? "FIGHT" : "WAIT IN ROOM"}</button><button data-da="cancel" data-id="${d.id}">CANCEL</button>`
          : `<button data-da="remove" data-id="${d.id}">REMOVE</button>`;
    const state = d.dir === "out" && d.status === "pending" ? "WAITING FOR ANSWER" : d.dir === "in" && d.status === "pending" ? "NEEDS YOUR ANSWER" : DUEL_STATUS[d.status];
    return `<div class="drow s-${d.status}${live ? " live" : ""}"><div class="dwho"><b>${d.name || short(d.peer)}</b><small>${d.ranked ? "RANKED" : "PRACTICE"} · ${d.wager ? "SEALED WAGER" : "NO WAGER"} · ROOM ${d.room} · ${ago(d.at)}</small></div><span class="dst">${state}</span><div class="dact">${acts}</div></div>`;
  };
  const sect = (title: string, icon: string, rows: Duel[], empty: string) =>
    `<div class="dsec"><h3>${icon} ${title} <em>${rows.length}</em></h3>${rows.length ? rows.map(row).join("") : `<p class="dempty">${empty}</p>`}</div>`;
  $(".duels").innerHTML =
    sect("INCOMING", ICON.down, list.filter((d) => d.dir === "in"), "No challenges yet. When someone challenges you, it lands here, even while you are away.") +
    sect("SENT", ICON.send, list.filter((d) => d.dir === "out"), "You have not challenged anyone. Pick a fighter from the leaderboard: the challenge goes on-chain at once.");
  $$<HTMLButtonElement>(".duels [data-da]").forEach((b) =>
    b.addEventListener("click", () => {
      const d = duels.find((x) => x.id === b.dataset.id);
      if (!d) return;
      const a = b.dataset.da;
      if (a === "accept") acceptDuel(d);
      else if (a === "decline") declineDuel(d);
      else if (a === "enter") enterDuel(d);
      else if (a === "cancel") {
        d.status = "cancelled";
        saveDuels();
      } else if (a === "remove") {
        duels = duels.filter((x) => x !== d);
        saveDuels();
      }
    }),
  );
}
function openDuels() {
  if (!econ) return toast("Your fighter account is still being set up");
  if (front !== "menu") enterMenu();
  renderDuels();
  go("scr-duels");
  void pollInbox();
}
$(".bell").addEventListener("click", openDuels);
$(".openduels").addEventListener("click", openDuels);
$(".newduel").addEventListener("click", () => {
  boardForChallenge = true;
  void renderBoard();
});

function renderWager() {
  const el = $(".wageropt");
  $("b", el).textContent = wager ? `${wager} cBLOOD` : "OFF";
  $("small", el).textContent = wager
    ? "your stake is encrypted: your rival never learns it. Winner takes 2 x the smaller stake."
    : "stake cBLOOD on this duel, sealed with FHE";
}
const cycleWager = (dir: number) => {
  wager = WAGERS[(WAGERS.indexOf(wager) + dir + WAGERS.length) % WAGERS.length];
  store.set("bloodlock.wager", String(wager));
  renderWager();
  fx.uiMove();
};
$(".wageropt").addEventListener("cycle", (e) => cycleWager((e as CustomEvent).detail));
$(".wageropt").addEventListener("click", (e) => {
  const arr = (e.target as HTMLElement).closest(".arr");
  cycleWager(arr && arr === $(".wageropt").querySelector(".arr") ? -1 : 1);
});
renderWager();
$(".findrival").addEventListener("click", () => {
  boardForChallenge = true;
  void renderBoard();
});
let boardForChallenge = false;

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
      void syncName();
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
    resetRoomCard();
    renderWager();
    const d = activeDuel;
    if (!d) leaveDuelMode();
    go("scr-versus");
    if (d) void openDuelRoom(d);
    else if (pendingRoom) {
      $<HTMLInputElement>(".code").value = pendingRoom;
      pendingRoom = "";
      $(".joinbtn").click();
    }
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
const inviteUrl = (code: string) => `${location.origin}${location.pathname}?room=${code}`;
function resetRoomCard() {
  $(".roomcard").classList.add("hidden");
  $(".hostbtn").classList.remove("hidden");
  $(".roomwait").classList.remove("ok");
}
$(".hostbtn").addEventListener("click", async () => {
  const st = $(".vsstatus");
  try {
    room?.close();
    room = new Room();
    st.textContent = "Opening a room…";
    const code = await room.host();
    st.textContent = "";
    $(".roomcode").textContent = code;
    $(".rwt").textContent = "waiting for your rival to join…";
    $(".hostbtn").classList.add("hidden");
    $(".roomcard").classList.remove("hidden");
    nav.focus($(".copycode"), false);
    fx.uiSlam();
    await room.waitForGuest();
    $(".roomwait").classList.add("ok");
    $(".rwt").textContent = "rival connected";
    await versusHandshake(room);
  } catch (e: any) {
    resetRoomCard();
    st.textContent = String(e?.message || e);
  }
});
async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(text, 6000);
  }
}
$(".copycode").addEventListener("click", () => copyText($(".roomcode").textContent || "", "Room code copied"));
$(".sharelink").addEventListener("click", async () => {
  const code = $(".roomcode").textContent || "";
  const url = inviteUrl(code);
  if (navigator.share) {
    try {
      return await navigator.share({ title: "BLOODLOCK", text: `Fight me in BLOODLOCK. Room ${code}`, url });
    } catch {
      /* closed the share sheet */
    }
  }
  void copyText(url, "Invite link copied");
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
    st.textContent = String(e?.message || e);
  }
});

async function versusHandshake(r: Room) {
  const st = $(".vsstatus");
  const be = backend();
  const helloP = r.next("hello", 20000);
  // only *whether* I wager crosses the wire: the amount goes to the vault encrypted
  const myWager = econ ? wager : 0;
  r.send({ t: "hello", fighter: pick, address: account?.address, ranked: be.kind === "ranked", name: fighterName(), wager: myWager > 0 });
  const hello = await helloP;
  if (hello.ranked !== (be.kind === "ranked")) {
    st.textContent = "One of you is in Practice and the other in Ranked — both pick the same mode.";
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
  // the sealed stake lands in the background while the fight starts
  const staked = myWager > 0 && econ ? econ.stake(matchId, myWager).then(() => true, (e) => (console.warn("stake", e), false)) : Promise.resolve(false);
  await runMatch({
    mode: "pvp",
    backend: be,
    defs,
    mySide,
    matchId: Promise.resolve(matchId),
    maxHp: [100, 100],
    style,
    room: r,
    tags,
    wager: { mine: myWager, theirs: !!hello.wager, staked },
  });
}

// ------------------------------------------------------------------ arenas
/** Ladder floors alternate sets; a duel picks one from its room code (both browsers agree); training is the Pit. */
const MARKET_FLOORS = new Set([1, 4, 6]);
function arenaFor(setup: { mode: string; floor?: number; room?: Room; street?: boolean }): ArenaId {
  const forced = new URLSearchParams(location.search).get("arena");
  if (forced === "pit" || forced === "market") return forced;
  if (setup.street) return "market";
  if (setup.mode === "ladder") return MARKET_FLOORS.has(setup.floor ?? 0) ? "market" : "pit";
  if (setup.mode === "pvp" && setup.room?.code) return [...setup.room.code].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 2 ? "market" : "pit";
  return "pit";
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
  const arenaReady = stage.useArena(arenaFor(setup));
  const m = new Match(setup, stage, input, fx, hud);
  match = m;
  matchSetup = setup;
  paused = false;
  if (import.meta.env.DEV) Object.assign(window, { __match: m });
  be.onTx = (e) => hud.chain(e, account?.kind === "gasless");
  const foot = setup.street
    ? `RUST MARKET · STREET FIGHT · ZAMA FHE`
    : setup.mode === "ladder"
      ? `${FLOORS[setup.floor].toUpperCase()} · ${be.kind === "ranked" ? "RANKED" : "PRACTICE"} · ZAMA FHE`
      : setup.mode === "pvp"
        ? `VERSUS · ${be.kind === "ranked" ? "RANKED" : "PRACTICE"} · ZAMA FHE`
        : "TRAINING ROOM";
  try {
    if (setup.mode === "training") {
      loading("Opening the training room…");
      await Promise.all([m.load(), arenaReady]);
    } else await Promise.all([vsScreen(setup.defs, setup.tags, foot), m.load(), arenaReady]);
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
  fx.music("fight");
  applyTouch();
  onMatch?.(m);
  const saver = setup.mode === "pvp" || setup.street ? 0 : window.setInterval(() => saveSession(m, setup), 2000);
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
  fx.music("menu");
  if (setup.street) return result; // AFTER DARK takes it from here (keys, crew point)
  if (setup.mode === "training") {
    // the training room is an unranked on-chain match: close it in the background
    (be as ChainBackend).closeInBackground(setup.matchId);
    enterMenu();
    toast(result.note === "Training complete" ? "Training complete — you're ready for the ladder" : "Training closed", 3200);
    return;
  }
  if (activeDuel) {
    activeDuel.status = "done";
    saveDuels();
    leaveDuelMode();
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
// ------------------------------------------------------------------ AFTER DARK (the street district)
async function enterStreet() {
  if (!worldAddresses()) return toast("AFTER DARK is not deployed in this build");
  try {
    backend(false);
  } catch (e: any) {
    return toast(e?.message || "Create your fighter account first");
  }
  if (!world) startEconomy();
  if (!world) return toast("Create your fighter account first");
  loading("Walking into the Rust Market…");
  try {
    nav.clear();
    $("#menu").classList.add("hidden");
    front = "street";
    await afterDark.enter();
  } catch (e: any) {
    console.error(e);
    afterDark.leave();
    enterMenu();
    toast(e?.message || "Could not open the street");
  } finally {
    loading(null);
  }
}

function exitStreet() {
  afterDark.leave();
  enterMenu();
}

/** a street fight: an unranked on-chain match against the challenger, then back to the street */
async function streetFight(npc: number): Promise<{ won: boolean; matchId?: string } | null> {
  let out: { won: boolean; matchId?: string } | null = null;
  try {
    const be = backend(false);
    loading("Checking the chain…");
    if (!(await be.clearStale("ladder", confirmForfeit, (m) => loading(m)))) return null;
    loading("Sealing your Hidden Style on Zama…");
    const st = await be.startStreetFight(pick, npc, style, (m) => loading(m));
    loading(null);
    afterDark.street.suspend(true);
    $("#street").classList.add("hidden");
    const result = await runMatch({
      mode: "ladder" as const,
      street: true,
      backend: be,
      defs: [FIGHTERS[pick], FIGHTERS[npc]] as [any, any],
      mySide: 0 as const,
      matchId: st.matchId,
      maxHp: [100, st.bossHp] as [number, number],
      floor: npc,
      floorName: "Rust Market",
      style,
      tags: [fighterName(), "STREET CHALLENGER"] as [string, string],
    });
    if (result) out = { won: result.won, matchId: await st.matchId.catch(() => undefined) };
  } catch (e: any) {
    console.error(e);
    toast(e?.shortMessage || e?.message || "The fight could not start");
  } finally {
    loading(null);
    if (afterDark.active) {
      // runMatch may have fallen back to the menu: the street takes the screen again
      nav.clear();
      showcase.hide();
      $("#menu").classList.add("hidden");
      front = "street";
      await stage.useArena("market");
      afterDark.street.suspend(false);
      $("#street").classList.remove("hidden");
    }
  }
  return out;
}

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
      text: () =>
        touchOn()
          ? "Flick the stick <b>up and sideways</b> to <b>somersault</b> (straight up jumps)"
          : nav.device === "pad"
            ? "Push <b>up and sideways</b> to <b>somersault</b> (straight up jumps)"
            : "<kbd>W</kbd> + <kbd>A</kbd> or <kbd>D</kbd>: <b>front or back flip</b> (<kbd>W</kbd> alone jumps)",
      done: (e) => e.e === "air" && e.kind !== "jump",
    },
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
      text: () => `Your meter is full. Press ${k("SPACE", "the padlock button")} for a <b>Secret Commit</b>: pick a style, set a Rage bet, SEAL`,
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
          ? "The Lock is broken, in Practice. Switch to Ranked to put a run on the leaderboard."
          : "The Lock is broken. Ladder cleared: your run is on the leaderboard."
        : `${FLOORS[setup.floor]} cleared. The next floor is waiting.`
      : practice
        ? `Your practice run ends on ${FLOORS[setup.floor]}. Your Ranked run is untouched.`
        : `Your run ends on ${FLOORS[setup.floor]}. Permadeath: start again from Floor 1.`;
  } else sub = result.note ?? (result.won ? "Your rival's seal broke first." : "Outsealed. Run it back.");
  const me = setup.mySide as 0 | 1;
  t.className = `resulttitle ${result.draw ? "draw" : result.won ? "win" : "lose"}`;
  $("#scr-result").className = `screen ${result.draw ? "draw" : result.won ? "win" : "lose"}`;
  $(".rkick").textContent = `${setup.mode === "ladder" ? `FLOOR ${setup.floor + 1} · ${(FLOORS[setup.floor] || "").split("—").pop()!.trim().toUpperCase()}` : "VERSUS"} · ${practice ? "PRACTICE" : "RANKED"}`;
  const names = setup.tags as [string, string] | undefined;
  $(".rscore").innerHTML = `<div class="rs me"><b>${result.wins[me]}</b><span>${setup.defs[me].name}<small>${names?.[me] ?? "YOU"}</small></span></div><em>VS</em><div class="rs them"><b>${result.wins[1 - me]}</b><span>${setup.defs[1 - me].name}<small>${names?.[1 - me] ?? "RIVAL"}</small></span></div>`;
  $(".resultsub").textContent = sub;
  const hashes: string[] = setup.backend.hashes?.length ? setup.backend.hashes : result.txs;
  $(".rstats").innerHTML = [
    [ICON.lock, String(result.commits.length), "SECRET COMMITS"],
    [ICON.chain, String(hashes.length), "ON-CHAIN TX"],
    [ICON.gas, "0", "GAS YOU PAID"],
    [ICON.shield, practice ? "NO" : "YES", "COUNTS FOR RANK"],
  ]
    .map(([i, v, l]) => `<div>${i}<b>${v}</b><small>${l}</small></div>`)
    .join("");
  $(".rpay").innerHTML = "";
  $(".again").textContent = setup.mode === "ladder" ? (result.won ? "NEXT FLOOR" : "NEW RUN") : "NEW DUEL";
  $(".txs").innerHTML = hashes.length
    ? `${ICON.chain} Proof on Sepolia: ${hashes
        .slice(-5)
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
    opp: c.oppMove !== undefined ? `${moveName(c.oppMove)} ×${c.oppBet}` : `${ICON.lock} sealed`,
    c,
  }));
  const table = (rs: typeof rows) =>
    `<div class="rvh">THE REVEAL <small>every sealed move, decrypted after the match</small></div>${rs
      .map((r) => {
        const myWin = r.c.outcome === (me === 0 ? 2 : 1);
        const cls = r.c.outcome === 0 ? "d" : myWin ? "w" : "l";
        const res = r.c.outcome === 0 ? "DEFLECTED" : myWin ? `+${r.c.damage} HP` : `-${r.c.damage} HP`;
        return `<div class="rvrow ${cls}"><span class="n">#${r.i + 1}<small>RD ${r.round} · ${r.who === "YOU" ? "YOUR COMMIT" : "RIVAL COMMIT"}</small></span><span class="m">${r.me}</span><em>vs</em><span class="m">${r.opp}</span><b>${res}</b></div>`;
      })
      .join("")}`;
  $(".revealtable").innerHTML = rows.length ? table(rows) : "";
  void payouts(result, setup);
  if (setup.backend.revealHistory && result.matchId && rows.length) {
    $(".revealtable").insertAdjacentHTML("beforeend", `<div class="rvnote">${ICON.relay} Settling the match on-chain, then decrypting every sealed move…</div>`);
    try {
      await result.settled;
      if (lastResult?.result !== result) return;
      const hist = await setup.backend.revealHistory(result.matchId);
      hist.forEach((h: any, i: number) => {
        if (!rows[i]) return;
        const opp = me === 0 ? h.m2 : h.m1;
        const ob = me === 0 ? h.b2 : h.b1;
        rows[i].opp = `${moveName(opp)} ×${ob}`;
      });
      $(".revealtable").innerHTML = table(rows) + `<div class="rvnote ok">${ICON.check} Decrypted from the chain: anyone can re-check every move.</div>`;
    } catch (e) {
      console.warn(e);
    }
  }
}

/** after the match settles: claim a Ranked reward, settle a sealed wager; amounts decrypted with my own key */
async function payouts(result: MatchResult, setup: any) {
  if (!econ || !result.matchId || setup.mode === "training") return;
  const id = result.matchId;
  const line = (cls: string, html: string) => {
    let el = document.querySelector<HTMLElement>(`.payout.${cls}`);
    if (!el) {
      el = document.createElement("div");
      el.className = `payout ${cls}`;
      $(".rpay").appendChild(el);
    }
    el.innerHTML = html;
  };
  const w = setup.wager as { mine: number; theirs: boolean; staked: Promise<boolean> } | undefined;
  const wagered = !!w && (w.mine > 0 || w.theirs);
  const ranked = setup.backend.kind === "ranked";
  if (!wagered && !(ranked && result.won)) return;
  if (wagered) line("wg", `${ICON.lock} Sealed wager: settling once the match is final on-chain…`);
  if (ranked && result.won) line("rw", `${ICON.lock} cBLOOD reward: waiting for the match to settle…`);
  await result.settled;
  if (lastResult?.result !== result) return;
  if (ranked && result.won)
    void (async () => {
      try {
        line("rw", `${ICON.dice} cBLOOD reward: rolling the encrypted bonus…`);
        const r = await econ!.claimReward(setup.mode === "pvp", id);
        line("rw", `${ICON.unlock} <b>+${r.amount} cBLOOD</b> reward: ${r.base} base + ${r.amount - r.base} sealed bonus (FHE randomness), decrypted with your key`);
        renderPurse();
      } catch (e: any) {
        line("rw", `${ICON.warn} reward: ${e?.shortMessage || e?.message || e}`);
      }
    })();
  if (wagered)
    void (async () => {
      try {
        await w!.staked;
        // the winner (side 0 on a draw) sends the payout; the other side reads it
        const leader = result.draw ? setup.mySide === 0 : result.won;
        const pot = await econ!.settle(id, leader);
        line(
          "wg",
          pot === 0
            ? `${ICON.unlock} Sealed wager: nothing was matched, every stake went home`
            : `${ICON.unlock} Sealed wager: pot of <b>${pot} cBLOOD</b> ${result.won ? "is yours" : "went to your rival"}. Neither stake was ever public.`,
        );
        renderPurse();
      } catch (e: any) {
        line("wg", `${ICON.warn} wager: ${e?.shortMessage || e?.message || e}`);
      }
    })();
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
    history.length = 0;
    history.push("scr-main");
    mode = "versus";
    openSelect();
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
  const grid = result.commits.map((c) => (c.outcome === 0 ? "draw" : c.outcome === (me === 0 ? 2 : 1) ? "won" : "lost")).join(" / ");
  const line =
    setup.mode === "ladder"
      ? `${result.won ? "Cleared" : "Fell on"} ${FLOORS[setup.floor].split("—")[0].trim()} of the BLOODLOCK ladder as ${setup.defs[0].name} (${result.wins[0]}–${result.wins[1]})`
      : `${result.won ? "Won" : "Lost"} a sealed-move duel in BLOODLOCK as ${setup.defs[me].name} (${result.wins[me]}–${result.wins[1 - me]})`;
  const text = `${line}\nSecret Commits: ${grid || "none"}\nEvery Secret Commit encrypted with @zama_fhe FHE — nobody saw my moves. Zero gas.\n`;
  window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(location.href)}`, "_blank");
});

// ------------------------------------------------------------------ leaderboard
async function renderBoard() {
  const challenging = boardForChallenge;
  boardForChallenge = false;
  go("scr-board");
  const b = $(".board");
  const addrs = arenaAddresses();
  if (!addrs) {
    b.innerHTML = `<div style="padding:16px">The BLOODLOCK contracts aren't deployed in this build yet.</div>`;
    return;
  }
  b.innerHTML = `<div style="padding:16px">${challenging ? "Finding fighters to challenge…" : "Reading the chain…"}</div>`;
  try {
    const rp = new JsonRpcProvider(SEPOLIA_RPC, SEPOLIA_CHAIN_ID, { staticNetwork: true });
    const extra = econ ? await econ.namedPlayers().catch(() => []) : [];
    const rows = await leaderboard(new Contract(addrs.ladder, LADDER_ABI, rp), new Contract(addrs.versus, VERSUS_ABI, rp), new Contract(addrs.moveLog, MOVELOG_ABI, rp), extra);
    const prof = econ ? await econ.profiles(rows.map((r) => r.address)).catch(() => new Map()) : new Map();
    const now = Date.now() / 1000;
    const me = account?.address.toLowerCase();
    const named = (a: string) => !!prof.get(a.toLowerCase())?.name || a.toLowerCase() === me;
    // our own automated test fighters (browser tests on Sepolia) are not players: keep them off the board
    const TEST = /^(ALPHA|BRAVO|PURSE|T3ST)_\w*$|^(AIRTEST|ALLCHAIN|MOBILE|NAVWALK|RESUME|RINGTEST|SEALTEST)$/;
    const showTest = store.get("bloodlock.showtest") === "1"; // test hook: QA runs see their own test fighters
    const real = rows.filter((r) => showTest || r.address.toLowerCase() === me || !TEST.test(prof.get(r.address.toLowerCase())?.name || ""));
    const list = challenging
      ? [...real].sort((x, y) => (prof.get(y.address.toLowerCase())?.seen ?? 0) - (prof.get(x.address.toLowerCase())?.seen ?? 0))
      : real.filter((r) => r.bestFloor || r.clears || r.wins || r.losses || named(r.address));
    b.innerHTML = list.length
      ? `${challenging ? `<div class="bhint">${ICON.swords} Tap CHALLENGE: it is sent on-chain at once and waits in their inbox for a day. A green dot means they are online now.</div>` : ""}<table><tr><th>#</th><th>FIGHTER</th><th>LADDER</th><th>CLEARS</th><th>PVP</th><th></th></tr>${list
          .map((r, i) => {
            const a = r.address.toLowerCase();
            const p = prof.get(a);
            const mine = a === me;
            const name = mine ? fighterName() : p?.name || "";
            const live = p?.seen && now - p.seen < 600;
            return `<tr class="${mine ? "me" : ""}"><td>${i + 1}</td><td><div class="who"><span class="on ${live ? "live" : ""}"></span><b>${name || short(r.address)}</b>${name ? `<small>${short(r.address)}</small>` : ""}</div></td><td>${r.bestFloor ? `Floor ${r.bestFloor}` : "-"}</td><td>${r.clears}</td><td>${r.wins}W ${r.losses}L</td><td>${mine || !econ ? "" : `<button class="chal" data-addr="${r.address}" data-name="${(name || short(r.address)).replace(/"/g, "")}">${ICON.swords} CHALLENGE</button>`}</td></tr>`;
          })
          .join("")}</table>`
      : `<div style="padding:16px">No fighters yet. Be the first.</div>`;
    b.querySelectorAll<HTMLButtonElement>(".chal").forEach((btn) => btn.addEventListener("click", () => void challengePlayer(btn.dataset.addr!, btn.dataset.name!, btn)));
  } catch (e: any) {
    b.innerHTML = `<div style="padding:16px">${ICON.warn} ${e?.message || e}</div>`;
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
  $$<HTMLElement>(".opt[data-opt]").forEach((el) => {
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
$$<HTMLElement>(".opt[data-opt]").forEach((el) => {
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
  account: () => account?.address,
  hud,
  fx,
  stage,
  afterDark,
  world: () => world,
};
void boot();
