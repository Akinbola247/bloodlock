import { MAX_BET, MAX_RAGE, MOVE_NAMES, COMMITS } from "../chain/rules";
import type { TxEvent } from "../chain/backend";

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
      el.innerHTML = `<span>RAGE</span> <b>🔒 sealed</b>`;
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
    $(`.s${i} .commits`, this.root).innerHTML = Array.from({ length: COMMITS }, (_, k) => `<i class="${k < left ? "on" : ""}">🔒</i>`).join("");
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
      row = document.createElement("div");
      list.prepend(row);
      this.chainRows.set(e.id, row);
      while (list.children.length > 4) {
        const old = list.lastElementChild as HTMLElement;
        old.remove();
        for (const [k, v] of this.chainRows) if (v === old) this.chainRows.delete(k);
      }
    }
    if (e.state === "mined") this.chainCount++;
    const icon = { signing: "✍", relayed: "⛓", mined: "✔", failed: "✖" }[e.state];
    row.className = `tx ${e.state}`;
    row.innerHTML = `<b>${icon}</b> ${e.label}${e.hash ? ` <code>${e.hash.slice(0, 8)}…</code>` : ""}`;
    if (e.error) row.title = e.error;
    $(".chainhead", box).innerHTML = `⛓ <b>${this.chainCount}</b> on-chain${gasless ? " · gas sponsored" : ""}`;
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
    el.classList.remove("hidden");
    el.classList.toggle("counter", role === "counter");
    $(".clashtitle", el).textContent = role === "attack" ? "SECRET COMMIT" : "COUNTER IT";
    $(".clashsub", el).innerHTML =
      role === "attack"
        ? "Seal the style you will unleash. Nobody — not your rival, not the chain — can see it."
        : `<b>${who}</b> sealed a Secret Commit. Read it and seal the counter — or eat the full hit.`;
    $(".clashstage", el).textContent = "";
    $(".clashreveal", el).textContent = "";
    const moves = [...el.querySelectorAll<HTMLButtonElement>(".moves button")];
    moves.forEach((b, k) => {
      b.querySelector("small")!.textContent = role === "attack" ? STYLE_DESC[k] : ["beats GRAB", "beats EVADE", "beats STRIKE"][k];
    });
    const betsEl = $(".bets", el);
    betsEl.innerHTML = Array.from({ length: MAX_BET + 1 }, (_, b) => `<button data-bet="${b}" ${b > rage ? "disabled" : ""}>${b}</button>`).join("");
    $(".ragehave", el).textContent = `you have ${rage}`;
    const seal = $<HTMLButtonElement>(".seal", el);
    seal.disabled = false;
    moves.forEach((b) => (b.disabled = false));
    let move = -1,
      bet = 0;
    const refresh = () => {
      moves.forEach((b) => b.classList.toggle("on", Number(b.dataset.move) === move));
      betsEl.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.classList.toggle("on", Number(b.dataset.bet) === bet));
    };
    refresh();
    return new Promise((res) => {
      const bar = $(".clashtimer div", el);
      const secs = $(".clashsecs", el);
      const t0 = performance.now();
      const finish = () => {
        clearInterval(tick);
        cleanup();
        if (move < 0) move = Math.floor(Math.random() * 3);
        seal.disabled = true;
        moves.forEach((b) => (b.disabled = true));
        res({ move, bet });
      };
      const tick = setInterval(() => {
        const left = 1 - (performance.now() - t0) / (seconds * 1000);
        bar.style.width = `${Math.max(0, left * 100)}%`;
        secs.textContent = `${Math.max(0, Math.ceil(left * seconds))}s`;
        if (left <= 0) finish();
      }, 50);
      const onMove = (e: Event) => {
        move = Number((e.currentTarget as HTMLElement).dataset.move);
        refresh();
      };
      const onBet = (e: Event) => {
        const t = (e.target as HTMLElement).closest("button");
        if (t?.dataset.bet) {
          bet = Number(t.dataset.bet);
          refresh();
        }
      };
      const onKey = (e: KeyboardEvent) => {
        const k: Record<string, number> = { Digit1: 0, Digit2: 1, Digit3: 2, KeyJ: 0, KeyK: 1, KeyL: 2 };
        if (e.code in k) {
          move = k[e.code];
          refresh();
        }
        if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
          move = move < 0 ? (e.code === "ArrowLeft" ? 2 : 0) : (move + (e.code === "ArrowLeft" ? 2 : 1)) % 3;
          refresh();
        }
        if (e.code === "ArrowUp") bet = Math.min(rage, MAX_BET, bet + 1);
        if (e.code === "ArrowDown") bet = Math.max(0, bet - 1);
        if (e.code === "ArrowUp" || e.code === "ArrowDown") refresh();
        if ((e.code === "Enter" || e.code === "Space") && move >= 0) {
          e.preventDefault();
          finish();
        }
      };
      const onSeal = () => {
        if (move < 0) {
          $(".clashstage", el).textContent = "pick one first";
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

  clashStage(msg: string) {
    $(".clashstage", this.clashEl).textContent = msg;
  }

  clashReveal(html: string) {
    $(".clashreveal", this.clashEl).innerHTML = html;
  }

  hideClash() {
    this.clashEl.classList.add("hidden");
  }
}

export const moveName = (m?: number) => (m === undefined ? "??" : MOVE_NAMES[m] ?? "??");
