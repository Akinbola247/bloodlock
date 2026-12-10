import * as THREE from "three";
import { Street, type Spot } from "../game/street";
import type { Stage } from "../game/stage";
import type { Showcase } from "../game/menu/showcase";
import type { Input } from "../game/input";
import type { Fx } from "../game/fx";
import type { Nav } from "./nav";
import { ICON } from "./icons";
import { FIGHTERS } from "../data/fighters";
import type { Economy } from "../chain/economy";
import { HEAT, MAX_KEYS, RARITY, RARITY_COLOR, RELICS, type PlayerState, type Relic, type WorldClient } from "../chain/world";

/**
 * BLOODLOCK: AFTER DARK, the screen: the street HUD, the prompt for the spot in reach, digging, and one side panel
 * per spot (sealed caches, the Lock, the crew board, the night auction, the key box, relics).
 * Every action is an on-chain call through the player's gasless account; every secret goes in encrypted.
 */
export interface AfterDarkDeps {
  stage: Stage;
  showcase: Showcase;
  input: Input;
  nav: Nav;
  fx: Fx;
  toast(msg: string, ms?: number): void;
  ask(title: string, text: string, yes?: string, no?: string): Promise<boolean>;
  world(): WorldClient | null;
  econ(): Economy | null;
  pick(): number;
  /** run a street fight against roster fighter `npc`; resolves with the finished match */
  fight(npc: number): Promise<{ won: boolean; matchId?: string } | null>;
  exit(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const HEAT_COL = ["#4aa8ff", "#ffb02e", "#ff3b2f", "#ffe9a8"];
const errMsg = (e: any) => {
  const m = String(e?.shortMessage || e?.reason || e?.message || e);
  if (/NoKeys/.test(m)) return "No keys left. Claim the daily keys or win a street fight.";
  if (/TooSoon/.test(m)) return "Not yet: come back later.";
  if (/InCrew/.test(m)) return "You are already in a crew.";
  if (/Stale/.test(m)) return "That round is over: someone got there first.";
  if (/NotYours/.test(m)) return "That relic is not yours.";
  return m.length > 140 ? m.slice(0, 140) + "…" : m;
};

export class AfterDark {
  street: Street;
  active = false;
  panelOpen = false;
  private st: PlayerState | null = null;
  private crewName = "";
  private el = $("#street");
  private busy = false;
  private lockDigits = [0, 0, 0, 0];

  constructor(private d: AfterDarkDeps) {
    this.street = new Street(d.stage, d.showcase);
    this.street.onNear = (s) => this.prompt(s);
    $(".spx", this.el).addEventListener("click", () => this.closePanel());
    window.addEventListener("keydown", (e) => {
      if (!this.active || this.panelOpen || e.repeat || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (document.querySelector("#modal:not(.hidden)")) return;
      if (e.code === "KeyE" || e.code === "Enter") this.use();
      else if (e.code === "KeyF") void this.dig();
      else if (e.code === "KeyB") void this.bag();
      else if (e.code === "Escape") this.d.exit();
    });
    $$<HTMLButtonElement>("[data-sk]", this.el).forEach((b) =>
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const k = b.dataset.sk;
        if (k === "use") this.use();
        else if (k === "dig") void this.dig();
        else if (k === "bag") void this.bag();
        else if (k === "exit") this.d.exit();
      }),
    );
    this.bindStick();
    // the purse decrypts with the player's own key, as in the menus
    $(".stpurse", this.el).addEventListener("click", async () => {
      const e = this.d.econ();
      if (!e || this.busy) return;
      $(".stpurse b", this.el).textContent = "DECRYPTING";
      try {
        const v = await e.readBalance();
        this.d.toast(`${v} cBLOOD. Decrypted with your own key: nobody else can read this balance.`, 3600);
      } catch {
        this.d.toast("Could not decrypt your balance right now");
      }
      this.hud();
    });
  }

  private bindStick() {
    const stick = $(".sstick", this.el);
    const knob = $(".knob", stick);
    let id = -1;
    let cx = 0,
      cy = 0;
    const set = (dx: number, dy: number) => {
      const r = Math.min(1, Math.hypot(dx, dy) / 48);
      const a = Math.atan2(dy, dx);
      knob.style.transform = `translate(${Math.cos(a) * r * 36}px, ${Math.sin(a) * r * 36}px)`;
      this.street.stick.x = Math.cos(a) * r;
      this.street.stick.y = Math.sin(a) * r;
    };
    stick.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (id !== -1) return;
      id = e.pointerId;
      stick.setPointerCapture(id);
      const b = stick.getBoundingClientRect();
      cx = b.left + b.width / 2;
      cy = b.top + b.height / 2;
      set(e.clientX - cx, e.clientY - cy);
    });
    stick.addEventListener("pointermove", (e) => e.pointerId === id && set(e.clientX - cx, e.clientY - cy));
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      knob.style.transform = "";
      this.street.stick.x = this.street.stick.y = 0;
    };
    stick.addEventListener("pointerup", up);
    stick.addEventListener("pointercancel", up);
  }

  // ------------------------------------------------------------------ enter / leave
  async enter() {
    const pick = this.d.pick();
    // the street challenger: a different roster fighter every day
    const day = Math.floor(Date.now() / 86400000);
    let npc = day % FIGHTERS.length;
    if (npc === pick) npc = (npc + 1) % FIGHTERS.length;
    await this.street.enter(pick, npc);
    const s = this.street.spots.find((p) => p.kind === "fight")!;
    s.label = `${FIGHTERS[npc].name}`;
    s.hint = "STREET FIGHT · WIN +2 KEYS";
    this.active = true;
    this.el.classList.remove("hidden");
    this.d.input.releaseAll();
    void this.refresh(true);
  }

  leave() {
    this.closePanel();
    this.active = false;
    this.el.classList.add("hidden");
    this.street.leave();
  }

  update(dt: number) {
    const i = this.d.input;
    this.street.frozen = this.panelOpen || this.busy;
    this.street.update(dt, { left: i.left, right: i.right, up: i.up, down: i.block });
  }

  // ------------------------------------------------------------------ HUD
  private async refresh(first = false) {
    const w = this.d.world();
    if (!w) return;
    try {
      this.st = await w.state();
      const c = await w.crewList();
      const mine = c.crews.find((x) => x.id === c.mine);
      this.crewName = mine ? mine.name : "";
      this.hud();
      if (first) {
        this.restoreMarks();
        if (this.st.keys === 0 && this.dailyReady()) this.d.toast("Free keys at the KEY BOX (yellow sign, right of the Lock): 5 every day.", 4200);
      }
    } catch (e) {
      console.warn("street state", e);
    }
  }

  private hud() {
    const st = this.st;
    $(".stkeys b", this.el).textContent = st ? `${st.keys}/${MAX_KEYS}` : "–";
    const bal = this.d.econ()?.balance;
    const p = $(".stpurse", this.el);
    p.classList.toggle("open", bal !== null && bal !== undefined);
    $("b", p).textContent = bal === null || bal === undefined ? "SEALED" : String(bal);
    $("i", p).innerHTML = bal === null || bal === undefined ? ICON.lock : ICON.unlock;
    $(".stcrew b", this.el).textContent = this.crewName || "NO CREW";
  }

  private dailyReady() {
    return !!this.st && (this.st.nextDaily === 0 || this.st.nextDaily * 1000 <= Date.now());
  }

  private prompt(s: Spot | null) {
    const el = $(".stprompt", this.el);
    if (!s || this.panelOpen) return el.classList.add("hidden");
    $("b", el).textContent = s.label;
    $("small", el).textContent = s.hint;
    $(".k", el).textContent = this.d.nav.device === "pad" ? "A" : this.d.nav.device === "touch" ? "USE" : "E";
    el.classList.remove("hidden");
    this.d.fx.uiMove();
  }

  private heat(text: string, sub: string, color = "#fff", ms = 2200) {
    const el = $(".stheat", this.el);
    $("b", el).textContent = text;
    $("small", el).textContent = sub;
    el.style.setProperty("--hc", color);
    el.classList.remove("hidden");
    void el.offsetWidth;
    clearTimeout((el as any)._t);
    if (ms > 0) (el as any)._t = setTimeout(() => el.classList.add("hidden"), ms);
  }

  // ------------------------------------------------------------------ the panel
  private openPanel(title: string, html: string, first?: string) {
    const p = $(".stpanel", this.el);
    $(".sph b", p).textContent = title;
    $(".spb", p).innerHTML = html;
    if (!this.panelOpen) {
      this.panelOpen = true;
      p.classList.remove("hidden");
      this.el.classList.add("panel");
      $(".stprompt", this.el).classList.add("hidden");
      this.d.input.releaseAll();
      this.d.nav.push({ root: p, onBack: () => this.closePanel(), first: first ?? ".spb button, .spx", hints: [["ok", "SELECT"], ["back", "CLOSE"]] });
    } else this.d.nav.focus($(first ?? ".spb button, .spx", p) || $(".spx", p), false);
    this.d.fx.uiOk();
  }
  private body() {
    return $(".spb", this.el);
  }
  closePanel() {
    if (!this.panelOpen) return;
    const p = $(".stpanel", this.el);
    p.classList.add("hidden");
    this.el.classList.remove("panel");
    this.panelOpen = false;
    this.d.nav.pop(p);
    this.d.fx.uiBack();
    this.prompt(this.street.near);
  }
  private working(msg: string) {
    this.body().innerHTML = `<div class="busy">${esc(msg)}</div>`;
  }
  private on(sel: string, fn: (el: HTMLElement) => void) {
    $$(sel, this.body()).forEach((el) => el.addEventListener("click", () => fn(el)));
  }

  /** run a chain action with the panel showing progress; errors land in the panel */
  private async act<T>(msg: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.busy) return;
    this.busy = true;
    this.working(msg);
    try {
      return await fn();
    } catch (e) {
      console.warn(e);
      this.body().innerHTML = `<p class="fhe" style="border-color:#ff5a5a">${esc(errMsg(e))}</p><div class="row"><button class="ok">OK</button></div>`;
      this.on(".ok", () => this.closePanel());
      this.d.nav.focus($(".ok", this.body()), false);
      return undefined;
    } finally {
      this.busy = false;
      this.settle();
    }
  }

  /** re-read the HUD now and once more a few seconds later (a load-balanced RPC node can lag the last block) */
  private settle() {
    void this.refresh();
    setTimeout(() => this.active && void this.refresh(), 3500);
  }

  use() {
    const s = this.street.near;
    if (!s || this.busy) return;
    if (s.kind === "cache") this.cache(s.slot!);
    else if (s.kind === "lock") void this.lock();
    else if (s.kind === "crews") void this.crews();
    else if (s.kind === "auction") void this.auction();
    else if (s.kind === "daily") this.daily();
    else if (s.kind === "fight") void this.fight();
  }

  // ------------------------------------------------------------------ key box
  private daily() {
    const st = this.st;
    const ready = this.dailyReady();
    const next = st?.nextDaily ? new Date(st.nextDaily * 1000) : null;
    this.openPanel(
      "KEY BOX",
      `<div class="kv"><span>KEYS</span><b>${st?.keys ?? "–"} / ${MAX_KEYS}</b><span>STREET FIGHTS TODAY</span><b>${st?.fightsToday ?? 0} / 6</b></div>
       <p>Every sealed cache, every dig and every guess at the Lock costs one key. Five keys a day here; two more for each street fight you win.</p>
       ${ready ? `<div class="row"><button class="claim primary">CLAIM 5 KEYS</button></div>` : `<p class="fhe">Next daily keys: ${next ? next.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "soon"}. Win street fights for more.</p>`}`,
    );
    this.on(".claim", () =>
      this.act("Claiming your keys (gas sponsored)…", async () => {
        await this.d.world()!.claimDaily();
        this.d.fx.uiClank();
        this.heat("+5 KEYS", "THE CONDUCTOR NODS", "#ffd27a");
        this.closeAfter();
      }),
    );
  }

  private closeAfter() {
    this.busy = false;
    this.closePanel();
  }

  // ------------------------------------------------------------------ sealed caches
  private cache(slot: number) {
    this.openPanel(
      `SEALED CACHE ${slot + 1}`,
      `<p>Its tier and its cBLOOD were drawn with <b>FHE randomness</b> when it was sealed. Nobody can see inside: not other players, not bots reading the chain, not us.</p>
       <p class="fhe">Opening mints the loot to you and gives you its relic. Only your key can decrypt what you got. The crate reseals with a fresh draw.</p>
       <div class="row"><button class="open primary">OPEN · 1 KEY</button><button class="no">LEAVE IT</button></div>`,
    );
    this.on(".no", () => this.closePanel());
    this.on(".open", () =>
      this.act("Breaking the seal (gas sponsored), then decrypting your loot with your key…", async () => {
        const r = await this.d.world()!.openCache(slot);
        this.street.popCrate(slot);
        const p = this.street.player!.root.position;
        this.d.fx.spark(new THREE.Vector3(p.x, 1, p.z), RARITY_COLOR[r.tier], 30, 1);
        this.d.fx.uiSlam();
        this.openPanel(
          "CACHE OPENED",
          `<div class="big" style="color:${RARITY_COLOR[r.tier]}">${RARITY[r.tier]}</div>
           <div class="kv"><span>RELIC</span><b>${RELICS[r.kind]} #${r.relic}</b><span>LOOT</span><b>+${r.amount} cBLOOD</b></div>
           <p class="fhe">Decrypted with your key alone. To everyone else this crate held a ciphertext. Reveal the relic's rarity, or sell it sealed at the night auction.</p>
           <div class="row"><button class="ok primary">NICE</button><button class="bagb">RELICS</button></div>`,
        );
        this.on(".ok", () => this.closePanel());
        this.on(".bagb", () => void this.bag());
      }),
    );
  }

  // ------------------------------------------------------------------ the hunt
  private marksKey(round: number) {
    return `bloodlock.digs.${this.d.world()?.addrs.world}.${this.d.world()?.me}.${round}`;
  }
  private restoreMarks() {
    this.street.clearMarks();
    if (!this.st) return;
    try {
      for (const m of JSON.parse(localStorage.getItem(this.marksKey(this.st.huntRound)) || "[]")) this.street.mark(m.c, m.r, m.h);
    } catch {
      /* none */
    }
  }

  async dig() {
    const w = this.d.world();
    if (!w || this.busy || this.panelOpen) return;
    if (this.st && this.st.keys === 0) return this.d.toast("No keys left. Claim the daily keys at the KEY BOX or win a street fight.", 3600);
    const { col, row } = this.street.cellAt;
    this.busy = true;
    this.heat("DIGGING…", `CELL ${col + 1}·${row + 1} · ENCRYPTING YOUR POSITION`, "#ffd27a", 0);
    this.street.player?.play("stomp", 0.1);
    try {
      const { heat, round } = await w.dig(col, row);
      this.street.mark(col, row, heat);
      const key = this.marksKey(round);
      const list = JSON.parse(localStorage.getItem(key) || "[]");
      list.push({ c: col, r: row, h: heat });
      localStorage.setItem(key, JSON.stringify(list));
      const p = this.street.player!.root.position;
      this.d.fx.dust(new THREE.Vector3(p.x, 0.1, p.z), 18, 1);
      const sub = ["NOTHING NEAR. TRY FAR AWAY.", "SOMETHING WITHIN 5 STEPS.", "BURNING: 1-2 STEPS AWAY.", "THE TREASURE IS RIGHT HERE."][heat];
      this.heat(HEAT[heat], `${sub} · ONLY YOU SAW THIS`, HEAT_COL[heat], heat === 3 ? 4000 : 2600);
      if (heat === 3) {
        this.d.fx.uiSlam();
        this.busy = false;
        this.found();
      } else this.d.fx.uiClank();
    } catch (e) {
      this.heat("NO DIG", errMsg(e).toUpperCase(), "#ff5a5a", 3200);
    } finally {
      this.busy = false;
      this.settle();
    }
  }

  private found() {
    this.openPanel(
      "TREASURE FOUND",
      `<div class="big" style="color:#ffe9a8">FOUND</div>
       <p>Your encrypted dig matched the encrypted spot. To claim it, open your FOUND flag to the Zama KMS: it signs the decryption and the contract checks the proof, so the claim cannot be faked.</p>
       <p class="fhe">Prize: 60 cBLOOD + an encrypted random bonus. The treasure then moves to a new secret spot for everyone.</p>
       <div class="row"><button class="claim primary">CLAIM WITH KMS PROOF</button></div>`,
    );
    this.on(".claim", () =>
      this.act("Opening your FOUND flag to the KMS, fetching the signed proof, claiming…", async () => {
        const r = await this.d.world()!.claim(false);
        this.street.clearMarks();
        this.d.fx.uiSlam();
        this.openPanel("TREASURE CLAIMED", `<div class="big" style="color:#ffe9a8">+${r.prize} cBLOOD</div><p>Proven by the KMS signature on-chain. A new treasure is hidden: the hunt starts again.</p><div class="row"><button class="ok primary">OK</button></div>`);
        this.on(".ok", () => this.closePanel());
      }),
    );
  }

  // ------------------------------------------------------------------ the Lock
  private histKey(round: number) {
    return `bloodlock.lock.${this.d.world()?.addrs.world}.${this.d.world()?.me}.${round}`;
  }
  private async lock() {
    if (!this.panelOpen) this.openPanel("THE LOCK", `<div class="busy">Reading the Lock…</div>`);
    try {
      this.st = await this.d.world()!.state();
      this.hud();
    } catch (e) {
      return void (this.body().innerHTML = `<p class="fhe">${esc(errMsg(e))}</p>`);
    }
    const st = this.st;
    if (!st) return;
    let hist: { d: number[]; h: number }[] = [];
    try {
      hist = JSON.parse(localStorage.getItem(this.histKey(st.lockRound)) || "[]");
    } catch {
      /* none */
    }
    const cracked = hist.some((x) => x.h === 4);
    this.openPanel(
      "THE LOCK",
      `<div class="kv"><span>POT</span><b>${st.lockPot} cBLOOD</b><span>GUESSES THIS ROUND</span><b>${st.lockGuesses}</b><span>ROUND</span><b>#${st.lockRound + 1}</b></div>
       <p>Four digits, 0 to 7, drawn with FHE randomness. Your guess goes in <b>encrypted</b> (nobody can copy it from the mempool) and the contract tells <b>only you</b> how many digits sit in the right place. Every guess adds 10 to the pot.</p>
       <div class="wheels">${this.lockDigits
         .map((v, i) => `<div class="wheel"><button data-up="${i}">▲</button><b>${v}</b><button data-dn="${i}">▼</button></div>`)
         .join("")}</div>
       <div class="row" style="justify-content:center">${cracked ? `<button class="claim primary">CLAIM THE POT</button>` : `<button class="guess primary">GUESS · 1 KEY</button>`}</div>
       ${hist.length ? `<div class="hist">${hist.map((x) => `<div>${x.d.join(" ")}<em>${x.h}/4 IN PLACE</em></div>`).reverse().join("")}</div>` : ""}`,
      cracked ? ".claim" : ".guess",
    );
    const wheel = (i: number, dv: number) => {
      this.lockDigits[i] = (this.lockDigits[i] + dv + 8) % 8;
      $$(".wheel b", this.body())[i].textContent = String(this.lockDigits[i]);
      this.d.fx.uiMove();
    };
    this.on("[data-up]", (b) => wheel(Number(b.dataset.up), 1));
    this.on("[data-dn]", (b) => wheel(Number(b.dataset.dn), -1));
    this.on(".guess", () =>
      this.act("Encrypting your 4 digits, then the contract compares them under FHE…", async () => {
        const digits = [...this.lockDigits];
        this.street.spinLock();
        const h = await this.d.world()!.guess(digits);
        hist.push({ d: digits, h });
        localStorage.setItem(this.histKey(st.lockRound), JSON.stringify(hist));
        this.d.fx.uiClank();
        this.heat(`${h}/4`, h === 4 ? "CRACKED! CLAIM THE POT" : "DIGITS IN THE RIGHT PLACE · ONLY YOU SEE THIS", h === 4 ? "#ffe9a8" : h >= 2 ? "#ffb02e" : "#4aa8ff");
        this.busy = false;
        await this.lock();
      }),
    );
    this.on(".claim", () =>
      this.act("Opening your CRACKED flag to the KMS, fetching the signed proof, claiming the pot…", async () => {
        const r = await this.d.world()!.claim(true);
        this.d.fx.uiSlam();
        this.openPanel(
          "LOCK CRACKED",
          `<div class="big" style="color:#ffe9a8">+${r.prize} cBLOOD</div><p>The old code is now public for everyone to check${r.code ? `: <b>${r.code.join(" ")}</b>` : ""}. A new code is sealed.</p><div class="row"><button class="ok primary">OK</button></div>`,
        );
        this.on(".ok", () => this.closePanel());
      }),
    );
  }

  // ------------------------------------------------------------------ crews
  private async crews() {
    const w = this.d.world()!;
    this.openPanel("CREW BOARD", `<div class="busy">Reading the crews…</div>`);
    const c = await w.crewList().catch(() => null);
    if (!c) return void (this.body().innerHTML = `<p>Could not read the crews right now.</p>`);
    const mine = c.crews.find((x) => x.id === c.mine);
    const captain = mine && mine.captain.toLowerCase() === w.me.toLowerCase();
    // QA crews stay off the board, like test fighters on the leaderboard (localStorage bloodlock.showtest = 1 shows them)
    const showTest = localStorage.getItem("bloodlock.showtest") === "1";
    const rows = c.crews
      .filter((x) => showTest || x.id === c.mine || !/^T3ST/i.test(x.name))
      .slice(0, 12)
      .map(
        (x, i) =>
          `<div class="item" style="--rc:${x.id === c.leader ? "#ffd27a" : x.id === c.mine ? "#3ddc84" : "#555"}"><b>${i + 1}. ${esc(x.name)}${x.id === c.leader ? `<span class="tag" style="color:#ffd27a">TURF</span>` : ""}${x.id === c.mine ? `<span class="tag" style="color:#3ddc84">YOURS</span>` : ""}</b><small>${x.points} PTS THIS WEEK · ${x.members} MEMBER${x.members === 1 ? "" : "S"}</small>${
            !c.mine ? `<div class="acts"><button data-join="${x.id}">JOIN</button></div>` : ""
          }</div>`,
      )
      .join("");
    this.openPanel(
      "CREW BOARD",
      `<p>Every street fight a member wins scores a point. The week's leading crew holds the turf: its members loot <b>+25 %</b> from every cache. 10 % of each member's loot goes to the crew's <b>encrypted treasury</b>: only the captain can read it or pay it out.</p>
       ${mine ? `<div class="kv"><span>YOUR CREW</span><b>${esc(mine.name)}</b><span>ROLE</span><b>${captain ? "CAPTAIN" : "MEMBER"}</b></div>` : ""}
       <div class="list">${rows || `<p class="fhe">No crews yet. Found the first one.</p>`}</div>
       ${
         mine
           ? `<div class="row">${captain ? `<button class="tre primary">DECRYPT TREASURY</button>` : ""}<button class="leave">LEAVE CREW</button></div>${captain ? `<div class="payf hidden"><p class="fhe">Pay a member from the treasury. The amount is sent encrypted.</p><input class="pm" placeholder="member address 0x…" /><div class="row"><input class="pa" type="number" min="1" placeholder="cBLOOD" style="width:120px" /><button class="pay">PAY</button></div></div>` : ""}`
           : `<input class="cn" maxlength="16" placeholder="CREW NAME (16 MAX)" /><div class="row"><button class="found primary">FOUND A CREW</button></div>`
       }`,
      mine ? ".tre, .leave" : "[data-join], .cn",
    );
    this.on("[data-join]", (b) => this.act("Joining the crew…", async () => (await w.joinCrew(Number(b.dataset.join)), this.busy = false, await this.crews())));
    this.on(".leave", () => this.act("Leaving the crew…", async () => (await w.leaveCrew(), this.busy = false, await this.crews())));
    this.on(".found", () => {
      const name = $<HTMLInputElement>(".cn", this.body()).value.trim().toUpperCase().slice(0, 16);
      if (!name) return this.d.toast("Give your crew a name");
      void this.act(`Founding ${name}…`, async () => (await w.createCrew(name), this.busy = false, await this.crews()));
    });
    this.on(".tre", (b) => {
      b.textContent = "DECRYPTING…";
      void w
        .treasury(c.mine)
        .then((v) => {
          b.textContent = `TREASURY: ${v} cBLOOD`;
          $(".payf", this.body())?.classList.remove("hidden");
        })
        .catch((e) => (b.textContent = errMsg(e)));
    });
    this.on(".pay", () => {
      const to = $<HTMLInputElement>(".pm", this.body()).value.trim();
      const amt = Number($<HTMLInputElement>(".pa", this.body()).value);
      if (!/^0x[0-9a-fA-F]{40}$/.test(to) || !(amt > 0)) return this.d.toast("Enter a member address and an amount");
      void this.act("Encrypting the amount and paying from the treasury…", async () => {
        await w.payout(to, Math.floor(amt));
        this.d.toast("Paid. The amount stays private to the captain and the member.", 3600);
        this.closeAfter();
      });
    });
  }

  // ------------------------------------------------------------------ the night auction
  private async auction(tab: "open" | "sell" = "open") {
    const w = this.d.world()!;
    this.openPanel("NIGHT AUCTION", `<div class="busy">Reading the auction book…</div>`);
    const now = Date.now() / 1000;
    let html = `<div class="tabs"><button class="t-open ${tab === "open" ? "on" : ""}">LOTS</button><button class="t-sell ${tab === "sell" ? "on" : ""}">SELL A RELIC</button></div>`;
    if (tab === "open") {
      const lots = await w.auctions().catch(() => []);
      const live = lots.filter((a) => a.state !== 3);
      html += `<p class="fhe">Bids are encrypted cBLOOD, held here. The highest is tracked under FHE: no one sees any bid, not even the seller. At the close only the winner's seat is opened (KMS proof); losers are refunded.</p>
        <div class="list">${
          live
            .map((a) => {
              const ended = a.endsAt <= now;
              const left = Math.max(0, a.endsAt - now);
              const time = ended ? "ENDED" : left > 3600 ? `${Math.floor(left / 3600)}H ${Math.floor((left % 3600) / 60)}M LEFT` : `${Math.ceil(left / 60)} MIN LEFT`;
              const act = ended
                ? `<button data-settle="${a.id}">SETTLE</button>`
                : a.mine
                  ? `<small>YOURS</small>`
                  : a.bid
                    ? `<small>BID SEALED</small>`
                    : `<button data-bid="${a.id}">BID</button>`;
              return `<div class="item" style="--rc:#b36bff"><b>${RELICS[a.kind]} #${a.relic}${a.revealed ? `<span class="tag" style="color:#ffd27a">REVEALED</span>` : `<span class="tag" style="color:#b36bff">SEALED</span>`}</b><small>${time} · ${a.bids} SEALED BID${a.bids === 1 ? "" : "S"} · ${short(a.seller)}</small><div class="acts">${act}</div></div>`;
            })
            .join("") || `<p>No lots tonight. Sell a relic to open the book.</p>`
        }</div>
        <div class="bidf hidden"><p class="fhe">Your bid is encrypted before it leaves this device. A bid above your purse silently becomes 0: a bluff reveals nothing.</p><div class="row"><input class="ba" type="number" min="1" placeholder="cBLOOD" style="width:130px" /><button class="sendbid primary">SEAL BID</button></div></div>`;
    } else {
      const mine = await w.relics().catch(() => [] as Relic[]);
      html += `<p class="fhe">Listed relics sit in escrow until the close. Buyers see the kind, not the rarity (unless you reveal it first).</p>
        <div class="row"><span style="align-self:center;color:var(--dim);font-size:11px;letter-spacing:.1em">DURATION</span><button data-dur="5" class="on">5 MIN</button><button data-dur="60">1 H</button><button data-dur="1440">24 H</button></div>
        <div class="list">${mine.map((r) => `<div class="item" style="--rc:#b36bff"><b>${RELICS[r.kind]} #${r.id}</b><small>${r.revealed ? "REVEALED" : "SEALED RARITY"}</small><div class="acts"><button data-list="${r.id}">LIST</button></div></div>`).join("") || `<p>No relics yet. Open a sealed cache.</p>`}</div>`;
    }
    this.openPanel("NIGHT AUCTION", html, tab === "open" ? "[data-bid], [data-settle], .t-sell" : "[data-list], .t-open");
    this.on(".t-open", () => void this.auction("open"));
    this.on(".t-sell", () => void this.auction("sell"));
    let target = 0;
    this.on("[data-bid]", (b) => {
      target = Number(b.dataset.bid);
      $(".bidf", this.body()).classList.remove("hidden");
      this.d.nav.focus($(".ba", this.body()), false);
    });
    this.on(".sendbid", () => {
      const amt = Math.floor(Number($<HTMLInputElement>(".ba", this.body()).value));
      if (!(amt > 0)) return this.d.toast("Enter a bid in cBLOOD");
      void this.act("Encrypting your bid and sealing it (operator + bid in one sponsored tx)…", async () => {
        await w.bid(target, amt);
        this.d.fx.uiClank();
        this.d.toast("Bid sealed. Nobody can read it.", 3000);
        this.busy = false;
        await this.auction("open");
      });
    });
    this.on("[data-settle]", (b) =>
      this.act("Opening the winning seat to the KMS, then settling with its proof…", async () => {
        const r = await w.settle(Number(b.dataset.settle));
        this.d.toast(r.sold ? `Sold${r.winner ? ` to ${r.winner.toLowerCase() === w.me.toLowerCase() ? "you" : short(r.winner)}` : ""}. Losing bids refunded.` : "No bids: the relic went home.", 4200);
        this.busy = false;
        await this.auction("open");
      }),
    );
    let dur = 5;
    this.on("[data-dur]", (b) => {
      dur = Number(b.dataset.dur);
      $$("[data-dur]", this.body()).forEach((x) => x.classList.toggle("on", x === b));
    });
    this.on("[data-list]", (b) =>
      this.act("Listing the relic (escrowed until the close)…", async () => {
        await w.list(Number(b.dataset.list), dur);
        this.d.toast("Listed. Sealed bids are open.", 3000);
        this.busy = false;
        await this.auction("open");
      }),
    );
  }

  // ------------------------------------------------------------------ relics
  async bag() {
    const w = this.d.world();
    if (!w || this.busy) return;
    this.openPanel("RELICS", `<div class="busy">Finding your relics on-chain…</div>`);
    const rs = await w.relics().catch(() => [] as Relic[]);
    const draw = () => {
      this.openPanel(
        "RELICS",
        `<p class="fhe">A relic's kind is public. Its <b>rarity is encrypted</b>: you decrypt it with your key, reveal it to everyone, or sell it sealed.</p>
         ${rs.length ? `<div class="row"><button class="dec primary">DECRYPT ALL</button></div>` : ""}
         <div class="list">${
           rs
             .map((r) => {
               const known = r.rarity !== undefined;
               return `<div class="item" style="--rc:${known ? RARITY_COLOR[r.rarity!] : "#555"}"><b>${RELICS[r.kind]} #${r.id}</b><small>${known ? `<span style="color:${RARITY_COLOR[r.rarity!]}">${RARITY[r.rarity!]}</span>` : "RARITY SEALED"}${r.revealed ? " · REVEALED" : ""}</small><div class="acts">${r.revealed ? "" : `<button data-rev="${r.id}">REVEAL</button>`}</div></div>`;
             })
             .join("") || `<p>No relics yet. Every sealed cache drops one.</p>`
         }</div>`,
        rs.length ? ".dec" : ".spx",
      );
      this.on(".dec", (b) => {
        b.textContent = "DECRYPTING…";
        void w
          .rarities(rs)
          .then(draw)
          .catch((e) => (b.textContent = errMsg(e)));
      });
      this.on("[data-rev]", (b) =>
        this.act("Making the rarity publicly decryptable…", async () => {
          await w.revealRelic(Number(b.dataset.rev));
          const r = rs.find((x) => x.id === Number(b.dataset.rev))!;
          r.revealed = true;
          this.busy = false;
          draw();
        }),
      );
    };
    draw();
  }

  // ------------------------------------------------------------------ street fight
  private async fight() {
    const npc = this.street.npcId;
    const f = FIGHTERS[npc];
    const st = this.st;
    if (st && st.fightsToday >= 6) return this.d.toast("Six street fights a day earn keys. Come back tomorrow.", 3600);
    const go = await this.d.ask(
      `${f.name} WANTS A FIGHT`,
      `A best-of-3 on the street, played on-chain like the ladder (unranked). Win and claim +2 keys${this.crewName ? " and a point for your crew" : ""}.`,
      "FIGHT",
      "NOT NOW",
    );
    if (!go) return;
    const r = await this.d.fight(npc);
    if (r?.won && r.matchId) {
      this.heat("YOU WON", "CLAIMING +2 KEYS ON-CHAIN…", "#ffd27a", 0);
      try {
        await this.d.world()!.claimFight(r.matchId);
        this.heat("+2 KEYS", this.crewName ? `AND A POINT FOR ${this.crewName}` : "SPEND THEM ON THE STREET", "#ffd27a");
      } catch (e) {
        this.heat("NO KEYS", errMsg(e).toUpperCase(), "#ff5a5a", 3600);
      }
      this.settle();
    } else if (r) this.heat("BEATEN", "THE STREET REMEMBERS. TRY AGAIN.", "#ff5a5a");
  }
}
