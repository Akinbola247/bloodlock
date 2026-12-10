import { MAX_BET, MAX_RAGE, MOVE_NAMES, COMMITS } from "../chain/rules";
import type { TxEvent } from "../chain/backend";
import { ICON, STYLE_ICON } from "./icons";

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;

export type CommitRole = "attack" | "counter";

/** what a sealed style does when it wins, shown to the attacker */
const STYLE_DESC = ["a crushing blow", "a bone-breaking throw", "a vanish and a strike from behind"];

export class Hud {
  root = $("#hud");
  private clashEl = $("#clash");
  private bannerT = 0;
  /** last value written per slot: the HUD is updated every frame, the DOM only when something changed */
  private last = new Map<string, string | number>();
  private chainCount = 0;
  private chainRows = new Map<number, HTMLElement>();
  constructor() {
    // static icons in the markup (index.html carries data-icon placeholders)
    document.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
      const k = el.dataset.icon as keyof typeof ICON;
      if (ICON[k]) el.innerHTML = ICON[k];
    });
  }
  private changed(key: string, v: string | number) {
    if (this.last.get(key) === v) return false;
    this.last.set(key, v);
    return true;
  }

  show(on: boolean) {
    this.root.classList.toggle("hidden", !on);
    if (on) {
      this.last.clear(); // a new match: rewrite every slot once
      this.chainCount = 0;
      this.chainRows.clear();
      $(".chainlist", this.root).innerHTML = "";
      $(".chainhead", this.root).textContent = "";
      $(".chain", this.root).classList.add("hidden");
    }
  }

  setFighters(names: [string, string], colors: [string, string], tags: [string, string]) {
    for (const i of [0, 1]) {
      const s = $(`.s${i}`, this.root);
      $(".fname", s).textContent = names[i];
      $(".fname", s).style.color = colors[i];
      $(".tag", s).textContent = tags[i];
    }
  }

  setHp(i: number, hp: number, max: number) {
    if (!this.changed(`hp${i}`, `${hp}/${max}`)) return;
    const s = $(`.s${i}`, this.root);
    const pct = `${Math.max(0, (hp / max) * 100)}%`;
    $(".hpfill", s).style.width = pct;
    $(".hplag", s).style.width = pct;
    $(".hpnum", s).textContent = `${hp}`;
    s.classList.toggle("low", hp / max < 0.25);
  }

  setGuard(i: number, g: number) {
    g = Math.max(0, Math.round(g * 2) / 2);
    if (!this.changed(`g${i}`, g)) return;
    $(`.s${i} .gfill`, this.root).style.width = `${g}%`;
  }

  /** meter: full = a Secret Commit is ready (if any are left) */
  setMeter(i: number, m: number, commitsLeft: number) {
    m = Math.round(m);
    if (!this.changed(`m${i}`, `${m}/${commitsLeft}`)) return;
    const el = $(`.s${i} .meter`, this.root);
    el.classList.toggle("full", m >= 100 && commitsLeft > 0);
    $(".mfill", el).style.width = `${m}%`;
  }

  /** rage: number for the local player, null = hidden (opponent) */
  setRage(i: number, rage: number | null) {
    if (!this.changed(`r${i}`, rage ?? -1)) return;
    const el = $(`.s${i} .rage`, this.root);
    if (rage === null) {
      el.innerHTML = `<span>RAGE</span> <b class="sealedtag">${ICON.lock} SEALED</b>`;
      return;
    }
    el.innerHTML = `<span>RAGE</span>` + Array.from({ length: MAX_RAGE }, (_, k) => `<i class="${k < rage ? "on" : ""}"></i>`).join("");
  }

  /** rounds won (pips under the health bar) */
  setRounds(i: number, wins: number) {
    if (!this.changed(`w${i}`, wins)) return;
    $(`.s${i} .pips`, this.root).innerHTML = [0, 1].map((k) => `<i class="${k < wins ? "on" : ""}"></i>`).join("");
  }

  /** Secret Commits left (padlocks) */
  setCommits(i: number, left: number) {
    if (!this.changed(`c${i}`, left)) return;
    $(`.s${i} .commits`, this.root).innerHTML = Array.from({ length: COMMITS }, (_, k) => `<i class="${k < left ? "on" : ""}">${ICON.lock}</i>`).join("");
  }

  /** my two powers with their keys; cooldown is the fraction still to wait (0 = ready) */
  setPowers(names: [string, string]) {
    const el = $(".powers", this.root);
    el.innerHTML = names.map((n, k) => `<div class="pw" data-p="${k}"><kbd>${k ? "O" : "I"}</kbd><span>${n}</span><i></i></div>`).join("");
    this.last.delete("cd");
  }
  setCooldowns(c1: number, c2: number) {
    const a = Math.round(c1 * 20),
      b = Math.round(c2 * 20);
    if (!this.changed("cd", `${a}/${b}`)) return;
    const el = $(".powers", this.root);
    [a, b].forEach((v, k) => {
      const pw = el.querySelector<HTMLElement>(`[data-p="${k}"]`);
      if (!pw) return;
      pw.classList.toggle("ready", v === 0);
      pw.querySelector<HTMLElement>("i")!.style.width = `${v * 5}%`;
    });
  }

  setTimer(t: number) {
    const v = Math.max(0, Math.ceil(t));
    if (this.changed("t", v)) {
      const el = $(".timer", this.root);
      el.textContent = String(v);
      el.classList.toggle("hurry", v <= 10);
    }
  }

  setRoundLabel(text: string) {
    if (this.changed("rl", text)) $(".roundlabel", this.root).textContent = text;
  }

  setFloor(text: string) {
    $(".floorlabel", this.root).textContent = text;
  }

  ticker(text: string) {
    $(".ticker", this.root).textContent = text;
  }

  combo(n: number) {
    if (!this.changed("combo", n < 2 ? 0 : n)) return;
    const el = $(".combo", this.root);
    if (n >= 2) {
      el.textContent = `${n} HIT COMBO`;
      el.classList.add("show");
    } else el.classList.remove("show");
  }

  /** "SPACE — SECRET COMMIT" prompt when my meter is full */
  commitReady(on: boolean) {
    if (this.changed("cr", on ? 1 : 0)) {
      $(".commitready", this.root).classList.toggle("show", on);
      document.body.classList.toggle("commit-ready", on);
    }
  }

  banner(text: string, cls = "", ms = 1100) {
    const el = $(".banner", this.root);
    el.textContent = text;
    el.className = `banner show ${cls}`;
    const id = ++this.bannerT;
    if (ms > 0)
      setTimeout(() => {
        if (id === this.bannerT) el.classList.remove("show");
      }, ms);
  }

  hideBanner() {
    $(".banner", this.root).classList.remove("show");
  }

  // ------------------------------------------------------------------ live chain feed
  chain(e: TxEvent, gasless: boolean) {
    const box = $(".chain", this.root);
    box.classList.remove("hidden");
    const list = $(".chainlist", box);
    let row = this.chainRows.get(e.id);
    if (!row) {
      const a = document.createElement("a");
      a.target = "_blank";
      a.rel = "noopener";
      row = a;
      list.prepend(row);
      this.chainRows.set(e.id, row);
      while (list.children.length > 4) {
        const old = list.lastElementChild as HTMLElement;
        old.remove();
        for (const [k, v] of this.chainRows) if (v === old) this.chainRows.delete(k);
      }
    }
    if (e.state === "mined") this.chainCount++;
    const icon = { signing: ICON.sign, relayed: ICON.relay, mined: ICON.check, failed: ICON.cross }[e.state];
    const word = { signing: "signing", relayed: "in mempool", mined: "mined", failed: "failed" }[e.state];
    row.className = `tx ${e.state}`;
    if (e.hash) (row as HTMLAnchorElement).href = `https://sepolia.etherscan.io/tx/${e.hash}`;
    row.innerHTML = `<i>${icon}</i><span class="tl">${e.label}</span><span class="ts">${word}</span>${e.hash ? `<code>${e.hash.slice(0, 6)}…${e.hash.slice(-4)}</code>` : "<code></code>"}`;
    if (e.error) row.title = e.error;
    $(".chainhead", box).innerHTML = `<span class="live"></span><b>SEPOLIA</b><span class="cnt">${this.chainCount} tx</span>${gasless ? `<span class="gas">${ICON.gas} sponsored</span>` : ""}`;
  }

  // ------------------------------------------------------------------ training checklist
  training(title: string, step: string, i: number, n: number) {
    const el = $(".train", this.root);
    el.classList.remove("hidden");
    $(".tt", el).textContent = title;
    $(".ts", el).innerHTML = step;
    $(".tdots", el).innerHTML = Array.from({ length: n }, (_, k) => `<i class="${k < i ? "done" : k === i ? "cur" : ""}"></i>`).join("");
  }
  trainingDone() {
    const el = $(".train", this.root);
    el.classList.add("ok");
    setTimeout(() => el.classList.remove("ok"), 500);
  }
  hideTraining() {
    $(".train", this.root).classList.add("hidden");
  }

  // ------------------------------------------------------------------ the Secret Commit panel
  /**
   * attack: seal the secret style you will unleash. counter: the rival has sealed one — guess it and seal
   * the counter before the timer runs out. Resolves with the choice (a random move / bet 0 on timeout).
   */
  pickCommit(role: CommitRole, rage: number, seconds: number, who: string): Promise<{ move: number; bet: number }> {
    const el = this.clashEl;
    el.classList.remove("hidden", "sealing", "revealed");
    el.classList.toggle("counter", role === "counter");
    // restart the entrance animations
    const band = $(".cx-band", el);
    band.style.animation = "none";
    void band.offsetWidth;
    band.style.animation = "";
    $(".clashtitle", el).innerHTML = role === "attack" ? "SECRET <em>COMMIT</em>" : "COUNTER <em>IT</em>";
    $(".clashsub", el).innerHTML =
      role === "attack"
        ? "Seal the style you will unleash. Encrypted before it leaves this device: nobody can see it."
        : `<b>${who}</b> sealed a Secret Commit. Read it, seal the counter, and the hit reverses.`;
    $(".clashstage", el).textContent = "";
    $(".clashreveal", el).innerHTML = "";
    this.steps(-1);
    const moves = [...el.querySelectorAll<HTMLButtonElement>(".moves button")];
    moves.forEach((b, k) => {
      b.querySelector("small")!.textContent = role === "attack" ? STYLE_DESC[k] : ["beats GRAB", "beats EVADE", "beats STRIKE"][k];
    });
    const betsEl = $(".bets", el);
    betsEl.innerHTML = Array.from({ length: MAX_BET + 1 }, (_, b) => `<button data-bet="${b}" ${b > rage ? "disabled" : ""} aria-label="bet ${b}"><span>${b}</span></button>`).join("");
    const seal = $<HTMLButtonElement>(".seal", el);
    seal.disabled = false;
    moves.forEach((b) => (b.disabled = false));
    let move = -1,
      bet = 0;
    const refresh = () => {
      moves.forEach((b) => b.classList.toggle("on", Number(b.dataset.move) === move));
      betsEl.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
        const v = Number(b.dataset.bet);
        b.classList.toggle("on", v === bet);
        b.classList.toggle("fill", v > 0 && v < bet);
      });
      $(".ragehave", el).textContent = bet ? `+${8 * bet} dmg · ${rage - bet} of ${rage} Rage left` : `${rage} Rage · no bet`;
    };
    refresh();
    return new Promise((res) => {
      const bar = $(".clashtimer div", el);
      const secs = $(".clashsecs", el);
      const t0 = performance.now();
      let lastS = -1;
      const finish = () => {
        clearInterval(tick);
        cleanup();
        if (move < 0) move = Math.floor(Math.random() * 3);
        refresh();
        seal.disabled = true;
        moves.forEach((b) => (b.disabled = true));
        el.classList.add("sealing");
        this.steps(0);
        res({ move, bet });
      };
      const tick = setInterval(() => {
        const left = 1 - (performance.now() - t0) / (seconds * 1000);
        bar.style.transform = `scaleX(${Math.max(0, left)})`;
        const sNow = Math.max(0, Math.ceil(left * seconds));
        if (sNow !== lastS) {
          lastS = sNow;
          secs.textContent = String(sNow);
          el.classList.toggle("hurry", sNow <= 3);
          if (sNow <= 3 && sNow > 0) this.onTick?.();
        }
        if (left <= 0) finish();
      }, 50);
      const onMove = (e: Event) => {
        move = Number((e.currentTarget as HTMLElement).dataset.move);
        this.onPick?.();
        refresh();
      };
      const onBet = (e: Event) => {
        const t = (e.target as HTMLElement).closest("button");
        if (t?.dataset.bet) {
          bet = Number(t.dataset.bet);
          this.onPick?.();
          refresh();
        }
      };
      const onKey = (e: KeyboardEvent) => {
        const k: Record<string, number> = { Digit1: 0, Digit2: 1, Digit3: 2, KeyJ: 0, KeyK: 1, KeyL: 2 };
        if (e.code in k) {
          move = k[e.code];
          this.onPick?.();
          refresh();
        }
        if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
          move = move < 0 ? (e.code === "ArrowLeft" ? 2 : 0) : (move + (e.code === "ArrowLeft" ? 2 : 1)) % 3;
          this.onPick?.();
          refresh();
        }
        if (e.code === "ArrowUp") bet = Math.min(rage, MAX_BET, bet + 1);
        if (e.code === "ArrowDown") bet = Math.max(0, bet - 1);
        if (e.code === "ArrowUp" || e.code === "ArrowDown") {
          this.onPick?.();
          refresh();
        }
        if ((e.code === "Enter" || e.code === "Space") && move >= 0) {
          e.preventDefault();
          finish();
        }
      };
      const onSeal = () => {
        if (move < 0) {
          $(".clashstage", el).textContent = "Pick a style first";
          return;
        }
        finish();
      };
      moves.forEach((b) => b.addEventListener("click", onMove));
      betsEl.addEventListener("click", onBet);
      seal.addEventListener("click", onSeal);
      window.addEventListener("keydown", onKey);
      const cleanup = () => {
        moves.forEach((b) => b.removeEventListener("click", onMove));
        betsEl.removeEventListener("click", onBet);
        seal.removeEventListener("click", onSeal);
        window.removeEventListener("keydown", onKey);
      };
    });
  }
  /** UI sound hooks (set by the match) */
  onPick?: () => void;
  onTick?: () => void;

  /** step tracker after SEAL: -1 none, 0 encrypt, 1 relay, 2 on-chain, 3 rival, 4 decrypt, 5 all done */
  private steps(now: number) {
    this.clashEl.querySelectorAll<HTMLElement>(".cx-steps .st").forEach((st) => {
      const k = Number(st.dataset.st);
      st.classList.toggle("done", k < now);
      st.classList.toggle("now", k === now);
    });
  }

  /** progress from the chain backend: the message drives the step tracker; the text goes under the band */
  clashStage(msg: string) {
    const m = msg.toLowerCase();
    const step = /decrypt|kms/.test(m) ? 4 : /rival|waiting/.test(m) ? 3 : /mining|mined/.test(m) ? 2 : /signing|relay|retry|catching up/.test(m) ? 1 : /encrypt/.test(m) ? 0 : -2;
    if (step >= -1) this.steps(step);
    $(".clashstage", this.clashEl).textContent = msg.replace(/^⚠\s*/, "");
  }

  /** the face-off: my sealed choice vs the rival's (or a padlock while it stays sealed) */
  clashReveal(r: { me: { move: number; bet: number }; opp?: { move: number; bet: number }; winner: "me" | "opp" | "none"; head: string; sub: string }) {
    const el = this.clashEl;
    this.steps(5);
    el.classList.remove("sealing");
    el.classList.add("revealed");
    const card = (who: string, c: { move: number; bet: number } | undefined, cls: string) =>
      c
        ? `<div class="rv-card ${cls}"><span class="gl">${STYLE_ICON[c.move] ?? ICON.lock}</span><div><small>${who}</small><b>${MOVE_NAMES[c.move] ?? "?"}</b><em>BET ${c.bet}</em></div></div>`
        : `<div class="rv-card ${cls} sealed"><span class="gl">${ICON.lock}</span><div><small>${who}</small><b>SEALED</b><em>until the match ends</em></div></div>`;
    const tone = r.winner === "me" ? "gold" : r.winner === "opp" ? "red" : "";
    $(".clashreveal", el).innerHTML =
      card("YOU", r.me, r.winner === "me" ? "win" : r.winner === "opp" ? "lose" : "") +
      `<div class="rv-mid ${tone}"><b>${r.head}</b><small>${r.sub}</small></div>` +
      card("RIVAL", r.opp, `opp ${r.winner === "opp" ? "win" : r.winner === "me" ? "lose" : ""}`);
    $(".clashstage", el).textContent = "";
  }

  hideClash() {
    this.clashEl.classList.add("hidden");
    this.clashEl.classList.remove("sealing", "revealed", "hurry");
  }
}

export const moveName = (m?: number) => (m === undefined ? "??" : MOVE_NAMES[m] ?? "??");
