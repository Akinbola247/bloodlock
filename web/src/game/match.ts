import * as THREE from "three";
import { Fighter, ATTACKS, isPower, type AttackKind, type AirKind, type HitSpec } from "./fighter";
import { AI } from "./ai";
import { Trail } from "./render/trail";
import { Powers, type PowerHit } from "./powers";
import type { Stage } from "./stage";
import type { Input } from "./input";
import type { Fx } from "./fx";
import type { Hud } from "../ui/hud";
import { moveName } from "../ui/hud";
import type { Backend, CommitOutcome } from "../chain/backend";
import { START_RAGE, MAX_RAGE, MAX_BET, COMMITS } from "../chain/rules";
import { ROUND_TIME, ROUNDS_TO_WIN, MAX_ROUNDS, type FighterDef } from "../data/fighters";
import type { Room } from "../net/peer";

export interface MatchSetup {
  mode: "ladder" | "pvp" | "training";
  backend: Backend;
  defs: [FighterDef, FighterDef]; // by side
  mySide: 0 | 1;
  /** resolves when the match exists (Ranked: once the start transaction is mined) */
  matchId: Promise<string>;
  maxHp: [number, number];
  floor?: number;
  floorName?: string;
  style: number;
  room?: Room;
  tags: [string, string];
  /** continue an interrupted match (page reload): rounds/commits from the chain, private Rage + log from this browser */
  resume?: MatchSnapshot;
}

/** what a reload needs to pick a match back up */
export interface MatchSnapshot {
  round: number;
  wins: [number, number];
  commitsLeft: [number, number];
  rage: [number, number];
  log: CommitLog[];
}

export interface CommitLog {
  attacker: 0 | 1;
  round: number;
  myMove: number;
  myBet: number;
  oppMove?: number;
  oppBet?: number;
  /** contract convention: 0 draw, 1 side 1 won, 2 side 0 won */
  outcome: number;
  damage: number;
}
export type MatchResult = {
  won: boolean;
  draw: boolean;
  wins: [number, number];
  commits: CommitLog[];
  txs: string[];
  matchId?: string;
  note?: string;
  /** resolves once the last round report has settled the match on-chain (the reveal can be decrypted then) */
  settled: Promise<unknown>;
};

/** what the training checklist listens to */
export type MatchEvent =
  | { e: "walk"; dist: number }
  | { e: "air"; kind: AirKind }
  | { e: "land"; kind: AttackKind | "power"; blocked: boolean }
  | { e: "blocked" }
  | { e: "cast"; kind: "p1" | "p2" }
  | { e: "commitDone"; attacker: 0 | 1 };

const ARENA = 4.2;
const COMMIT_SECONDS = { attack: 9, counter: 6 };
/** move-log codes (one byte each, see logMove) */
const MV: Record<string, number> = { light: 1, heavy: 2, kick: 3, upper: 4, p1: 5, p2: 6, block: 7, land: 8, taken: 9, commit: 10, round: 11, pos: 12, jump: 13, front: 14, back: 15, air: 16, sweep: 17 };

export class Match {
  f: [Fighter, Fighter];
  me: Fighter;
  opp: Fighter;
  phase: "intro" | "brawl" | "commit" | "roundEnd" | "over" = "intro";
  timer = ROUND_TIME;
  round = 1;
  wins: [number, number] = [0, 0];
  commitsLeft: [number, number] = [COMMITS, COMMITS];
  ai?: AI;
  powers: Powers;
  /** training hooks */
  onEvent?: (ev: MatchEvent) => void;
  /** training: no clock, no KO */
  practiceRoom = false;
  private forfeiting = false;
  private rage: [number, number] = [START_RAGE, START_RAGE];
  private log: CommitLog[] = [];
  private txs: string[] = [];
  private resolveEnd!: (r: MatchResult) => void;
  private netT = 0;
  private remoteTarget = 0;
  private remoteY = 0;
  private remoteSpin = 0;
  private remoteAction = "";
  private offs: (() => void)[] = [];
  private slowmo = 1;
  private comboT = 0;
  private styles: [number, number] = [-1, -1];
  private matchId?: string;
  private reports: Promise<void>[] = [];
  private moves: number[] = [];
  private moveT = 0;
  private moveSeq = 0;
  private roundT = 0;
  private walked = 0;
  private wasBlocking = false;
  private heart?: ReturnType<typeof setInterval>;
  private v = new THREE.Vector3();

  constructor(
    private s: MatchSetup,
    private stage: Stage,
    private input: Input,
    private fx: Fx,
    private hud: Hud,
  ) {
    this.f = [new Fighter(s.defs[0]), new Fighter(s.defs[1])];
    this.me = this.f[s.mySide];
    this.opp = this.f[1 - s.mySide];
    this.styles[s.mySide] = s.style;
    if (s.mode === "ladder" || s.mode === "training") this.ai = new AI(s.floor ?? 0);
    this.powers = new Powers(
      stage.scene,
      fx,
      (a) => stage.addShake(a),
      (st, fl, c) => stage.impact(st, fl, c),
    );
    this.powers.onHit = (h) => this.onPowerHit(h);
    s.matchId.then((id) => (this.matchId = id)).catch(() => undefined);
    if (s.resume) {
      const r = s.resume;
      this.round = r.round;
      this.wins = [...r.wins];
      this.commitsLeft = [...r.commitsLeft];
      this.rage = [...r.rage];
      this.log = r.log.map((c) => ({ ...c }));
    }
  }

  /** the state a reload needs (saved by the menu while a match runs) */
  snapshot(): MatchSnapshot {
    return { round: this.round, wins: [...this.wins], commitsLeft: [...this.commitsLeft], rage: [...this.rage], log: this.log.map((c) => ({ ...c })) };
  }

  /** the on-chain id, once the start transaction is mined */
  get id() {
    return this.matchId;
  }

  private get oppSide(): 0 | 1 {
    return (1 - this.s.mySide) as 0 | 1;
  }

  private trails: Trail[] = [];

  async load() {
    await Promise.all(this.f.map((f) => f.load(this.stage.scene)));
    this.trails = this.f.map((f) => new Trail(this.stage.scene, f.def.color, f.def.id === 2 ? 0.3 : 0.22));
    for (const f of this.f) {
      f.remote = !!this.s.room && f === this.opp;
      f.onLand = (who, hard) => {
        this.fx.sLand(hard);
        this.fx.dust(this.v.set(who.x, 0, 0.1), hard ? 22 : 12, hard ? 1.3 : 1);
        if (hard) {
          this.fx.ring(this.v.set(who.x, 0.04, 0.1), who.def.color, 1.6, true, 0.4);
          this.stage.addShake(0.08);
        }
      };
    }
    this.f.forEach((f, i) => {
      f.maxHp = this.s.maxHp[i];
      f.hp = f.maxHp;
    });
    this.powers.prepare(this.f);
    this.stage.setAccents(this.s.defs[0].color, this.s.defs[1].color);
    this.hud.setFighters([this.s.defs[0].name, this.s.defs[1].name], [this.s.defs[0].color, this.s.defs[1].color], this.s.tags);
    this.hud.setFloor(this.s.mode === "training" ? "TRAINING" : this.s.floorName ?? (this.s.mode === "pvp" ? `VERSUS · ${this.s.backend.kind}` : ""));
    if (this.s.room) this.bindNet(this.s.room);
    this.placeFighters();
    await this.stage.prewarm(); // fighter + power shaders compile now, not on the first fireball
    this.powers.park();
  }

  start(): Promise<MatchResult> {
    this.stage.busy = true;
    this.hud.show(true);
    this.hud.setPowers([this.me.def.powers[0].name, this.me.def.powers[1].name]);
    this.refreshHud();
    this.input.clear();
    this.startRound();
    return new Promise((res) => (this.resolveEnd = res));
  }

  private placeFighters() {
    for (const f of this.f) f.ground();
    this.f[0].x = -1.6;
    this.f[1].x = 1.6;
    this.f[0].facing = 1;
    this.f[1].facing = -1;
    this.remoteTarget = this.opp.x;
    for (const f of this.f) {
      f.vanished = false;
      f.model.visible = true;
    }
  }

  private refreshHud() {
    for (const i of [0, 1] as const) {
      const f = this.f[i];
      this.hud.setHp(i, f.hp, f.maxHp);
      this.hud.setGuard(i, f.guard);
      this.hud.setMeter(i, f.meter, this.commitsLeft[i]);
      this.hud.setRage(i, i === this.s.mySide ? this.rage[i] : null);
      this.hud.setRounds(i, this.wins[i]);
      this.hud.setCommits(i, this.commitsLeft[i]);
    }
    this.hud.setTimer(this.timer);
  }

  // ======================================================================= rounds
  private startRound() {
    this.phase = "intro";
    this.powers.clear();
    this.placeFighters();
    for (const f of this.f) {
      f.hp = f.maxHp;
      f.guard = 100;
      f.cooldown.p1 = f.cooldown.p2 = 0;
      f.play("stance", 0.2);
      f.setState("intro");
    }
    this.timer = ROUND_TIME;
    this.roundT = 0;
    this.refreshHud();
    const final = this.wins[0] === ROUNDS_TO_WIN - 1 && this.wins[1] === ROUNDS_TO_WIN - 1;
    const label = this.s.mode === "training" ? "TRAINING" : final ? "FINAL ROUND" : `ROUND ${this.round}`;
    this.hud.setRoundLabel(this.s.mode === "training" ? "" : `ROUND ${this.round}`);
    this.hud.banner(label, final ? "red" : "", 1300);
    setTimeout(() => {
      if (this.phase !== "intro") return;
      this.hud.banner("FIGHT!", "red", 800);
      this.fx.sClash();
      this.phase = "brawl";
      this.f.forEach((f) => f.toIdle());
    }, 1500);
  }

  /** winner: side, or -1 for a drawn round */
  private async endRound(winner: -1 | 0 | 1, reason: "KO" | "TIME", fromNet = false) {
    if (this.phase === "roundEnd" || this.phase === "over") return;
    this.phase = "roundEnd";
    this.powers.clear();
    this.input.clear();
    this.hud.combo(0);
    this.hud.commitReady(false);
    const result = (winner === 0 ? 1 : winner === 1 ? 2 : 3) as 1 | 2 | 3;
    if (this.s.room && !fromNet) this.s.room.send({ t: "round", result, reason });
    const ws = winner >= 0 ? (winner as 0 | 1) : null;
    if (ws !== null) this.wins[ws]++;
    this.logMove("round", result);
    this.flushMoves(true);
    this.reports.push(this.s.matchId.then((id) => this.s.backend.reportRound(id, result)));

    const w = ws !== null ? this.f[ws] : null;
    const l = ws !== null ? this.f[(1 - ws) as 0 | 1] : null;
    for (const f of this.f) {
      f.attack = undefined;
      f.queued = undefined;
      f.vanished = false;
      f.model.visible = true;
    }
    const matchOver = (ws !== null && this.wins[ws] >= ROUNDS_TO_WIN) || this.round >= MAX_ROUNDS;
    let finale: Promise<void> | undefined;
    if (reason === "KO" && l) {
      this.slowmo = 0.35;
      l.play("ko", 0.05, 0.9);
      l.setState("ko");
      this.fx.sKO();
      this.fx.duck(0.15, 3.5);
      this.stage.addShake(0.5);
      this.stage.impact(1, 0.55, "#ffffff");
      this.fx.spark(this.v.set(l.x, 1.2, 0.1), w!.def.color, 90);
      this.hud.banner(matchOver ? w!.def.finisher : "K.O.", "red", matchOver ? 2600 : 1700);
      if (matchOver) finale = this.finisherCam(w!, l);
    } else {
      this.hud.banner(winner < 0 ? "DRAW" : "TIME", "", 1500);
      if (l) {
        l.play("hit", 0.1, 0.6);
        l.setState("hit");
        l.stun = 9;
      }
    }
    this.hud.setRounds(0, this.wins[0]);
    this.hud.setRounds(1, this.wins[1]);
    if (finale) await finale;
    else await sleep(1800);
    this.slowmo = 1;
    if (w && !finale) {
      w.play("taunt", 0.3);
      w.setState("victory");
    }
    if (matchOver) {
      const won = this.wins[this.s.mySide] > this.wins[this.oppSide];
      const draw = this.wins[0] === this.wins[1];
      this.hud.banner(draw ? "DRAW" : won ? "YOU WIN" : "YOU LOSE", won ? "gold" : "red", 0);
      await sleep(1800);
      this.end(won, draw);
      return;
    }
    if (w) this.hud.banner(`${w === this.me ? "YOU" : w.def.name} ${w === this.me ? "TAKE" : "TAKES"} ROUND ${this.round}`, w === this.me ? "gold" : "", 1400);
    await sleep(1600);
    if (this.phase !== "roundEnd") return;
    this.round++;
    this.startRound();
  }

  // ======================================================================= frame
  update(rawDt: number) {
    const dt = rawDt * this.slowmo;
    if (this.phase === "brawl") this.brawl(dt);
    for (const f of this.f) f.update(dt);
    // keep facing each other
    if (this.phase === "brawl") {
      const d = this.f[1].x - this.f[0].x;
      const turn = (f: Fighter) => f.state !== "attack" && !f.vanished && !f.airborne && f.y <= 0;
      if (turn(this.f[0])) this.f[0].facing = d >= 0 ? 1 : -1;
      if (turn(this.f[1])) this.f[1].facing = d >= 0 ? -1 : 1;
    }
    this.powers.update(dt, this.stage.clock.elapsedTime);
    this.f.forEach((f, i) => this.trails[i]?.update(dt, f.strikingLimb(), this.stage.camera));
    this.fx.update(dt);
    if (this.shot) this.stage.cinematic(this.shot.pos, this.shot.look, rawDt, this.shot.rate, this.shot.roll);
    else this.stage.frame(this.f[0].x, this.f[1].x, rawDt, this.phase === "commit" || (this.phase === "roundEnd" && this.slowmo < 1), Math.max(this.f[0].y, this.f[1].y));
    if (this.comboT > 0) {
      this.comboT -= rawDt;
      if (this.comboT <= 0) this.hud.combo(0);
    }
    const me = this.me;
    this.hud.setCooldowns(me.cooldown.p1 / me.power("p1").cooldown, me.cooldown.p2 / me.power("p2").cooldown);
  }

  private brawl(dt: number) {
    this.roundT += dt;
    // ---- local control
    const mv = this.input.left ? -1 : this.input.right ? 1 : 0;
    const x0 = this.me.x;
    this.control(this.me, dt, mv, this.input.block, this.input.takeAttack(), this.input.takeJump() ? mv : undefined);
    if (this.input.takeCommit()) this.tryCommit(this.s.mySide);
    if (mv) {
      this.walked += Math.abs(this.me.x - x0);
      this.onEvent?.({ e: "walk", dist: this.walked });
    }
    if (this.me.blocking && !this.wasBlocking) this.logMove("block");
    this.wasBlocking = this.me.blocking;
    // ---- opponent
    if (this.ai) {
      const a = this.ai.update(this.opp, this.me, dt, this.commitsLeft[this.oppSide]);
      if (a.commit) this.tryCommit(this.oppSide);
      else this.control(this.opp, dt, a.move, a.block, a.attack, a.jump);
    } else if (!this.opp.vanished) {
      const gap = this.remoteTarget - this.opp.x;
      this.opp.x += Math.abs(gap) > 1.5 ? gap : gap * Math.min(1, dt * 14); // snap on teleports
      this.opp.setRemoteAir(this.remoteY, this.remoteSpin, dt);
    }
    if (this.phase !== "brawl") return;
    // ---- separation + arena bounds
    const gap = this.f[1].x - this.f[0].x;
    const minGap = 0.75;
    // fighters pass over each other in the air (a flip can cross up), never through each other on the floor
    if (Math.abs(gap) < minGap && !this.f[0].vanished && !this.f[1].vanished && this.f[0].y < 0.7 && this.f[1].y < 0.7) {
      const push = (minGap - Math.abs(gap)) / 2;
      const s = Math.sign(gap) || 1;
      if (this.me === this.f[0] || this.ai) this.f[0].x -= push * s;
      if (this.me === this.f[1] || this.ai) this.f[1].x += push * s;
    }
    for (const f of this.f) f.x = THREE.MathUtils.clamp(f.x, -ARENA, ARENA);

    // ---- melee hits: my attacks (and the AI's) are checked here; PvP remote hits arrive over the wire
    this.checkHit(this.me, this.opp, !!this.s.room);
    if (this.ai) this.checkHit(this.opp, this.me, false);
    // ---- powers leave the hands
    for (const f of this.ai ? this.f : [this.me]) {
      const spec = f.releasing();
      if (!spec) continue;
      const other = f === this.f[0] ? this.f[1] : this.f[0];
      this.powers.cast(f, other, spec);
      if (f === this.me && this.s.room) this.s.room.send({ t: "power", kind: f.attack as "p1" | "p2", x: f.x, f: f.facing });
    }

    // ---- clock (training has none)
    if (!this.practiceRoom && (!this.s.room || this.s.room.isHost)) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = 0;
        const [a, b] = [this.f[0].hp / this.f[0].maxHp, this.f[1].hp / this.f[1].maxHp];
        void this.endRound(a > b ? 0 : b > a ? 1 : -1, "TIME");
      }
    }
    this.hud.setTimer(this.timer);
    for (const i of [0, 1] as const) {
      this.hud.setGuard(i, this.f[i].guard);
      this.hud.setMeter(i, this.f[i].meter, this.commitsLeft[i]);
      this.hud.setHp(i, this.f[i].hp, this.f[i].maxHp);
    }
    this.hud.commitReady(this.me.meter >= 100 && this.commitsLeft[this.s.mySide] > 0);

    // ---- net sync
    if (this.s.room) {
      this.netT -= dt;
      if (this.netT <= 0) {
        this.netT = 1 / 20;
        const me = this.me;
        this.s.room.send({
          t: "state",
          x: me.x,
          f: me.facing,
          s: me.state,
          a: me.attack
            ? isPower(me.attack)
              ? me.power(me.attack).clip
              : ATTACKS[me.attack].clip
            : me.state === "air"
              ? me.air === "jump" ? "jump" : "flip"
              : me.state === "land"
                ? "land"
                : me.state === "walk"
                  ? "walk"
                  : me.blocking
                    ? "guard"
                    : "stance",
          y: Math.round(me.y * 100) / 100,
          r: Math.round(me.spinA * 100) / 100,
          g: me.guard,
          m: me.meter,
          b: me.blocking,
          hp: me.hp,
          v: me.vanished,
        });
      }
    }
    // ---- the brawl, written on-chain every few seconds
    this.moveT += dt;
    if (this.moveT >= 3) this.flushMoves();
  }

  private control(f: Fighter, dt: number, move: number, block: boolean, atk?: AttackKind, jump?: number) {
    if (f.state === "hit" || f.state === "ko" || f.state === "intro" || f.vanished) return;
    if (f.airborne) {
      // in the air every strike button is the flying kick (powers stay on the floor)
      if (atk && !isPower(atk) && f.tryAttack("air")) {
        this.fx.sWhoosh();
        if (f === this.me) this.logMove("air");
      }
      return;
    }
    if (f.state === "land") return;
    if (jump !== undefined && f.state !== "attack" && f.jump(jump)) {
      this.fx.sJump(f.air !== "jump");
      if (f === this.me) {
        this.logMove(f.air);
        this.onEvent?.({ e: "air", kind: f.air });
      }
      return;
    }
    if (atk === "kick" && block) atk = "sweep";
    f.blocking = block && f.state !== "attack";
    if (atk && f.tryAttack(atk)) {
      if (f.state === "attack" && f.stateT < 0.02) {
        this.fx.sWhoosh();
        if (f === this.me) {
          this.logMove(atk);
          if (isPower(atk)) this.onEvent?.({ e: "cast", kind: atk });
        }
      }
      return;
    }
    if (f.state === "attack") return;
    if (f.blocking) {
      if (f.state !== "block") {
        f.play("guard", 0.08);
        f.setState("block");
      }
      return;
    }
    if (move !== 0) {
      const back = Math.sign(move) !== f.facing;
      f.x += move * f.def.speed * (back ? 0.7 : 1) * dt;
      if (f.state !== "walk") {
        f.play("walk", 0.12, back ? -0.9 : 1);
        f.setState("walk");
      }
    } else if (f.state === "walk" || f.state === "block") f.toIdle();
  }

  private checkHit(att: Fighter, def: Fighter, remote: boolean) {
    const hit = att.activeHit();
    if (!hit || def.vanished) return;
    // height: ground strikes pass under a jump, a sweep whiffs on anyone off the floor, the uppercut is anti-air
    if (def.y > 0.45 && !hit.spec.air) return;
    if (hit.spec.low && def.y > 0.08) return;
    const reach = att.x + att.facing * hit.spec.range;
    const inFront = Math.sign(def.x - att.x) === att.facing;
    if (!inFront || Math.abs(def.x - att.x) > hit.spec.range + 0.15 || Math.abs(reach - def.x) > hit.spec.range) return;
    att.hitDone = true;
    const spec: HitSpec = att.phaseBonus ? { ...hit.spec, dmg: Math.round(hit.spec.dmg * 1.4), launch: true } : hit.spec;
    att.phaseBonus = false;
    this.applyHit(att, def, spec, hit.kind, this.v.set((att.x + def.x) / 2 + att.facing * 0.2, 1.3, 0.1).clone(), remote);
  }

  private onPowerHit(h: PowerHit) {
    const remote = !!this.s.room && h.target === this.opp;
    this.applyHit(h.owner, h.target, { dmg: h.spec.dmg, stun: h.spec.stun, push: h.spec.push, launch: h.spec.launch, chip: 0.25 }, "power", h.pos, remote);
  }

  /** a hit lands: the defender's client is authoritative over its own health (PvP sends it over) */
  private applyHit(att: Fighter, def: Fighter, spec: HitSpec, kind: AttackKind | "power", pos: THREE.Vector3, remote: boolean) {
    if (this.phase !== "brawl") return;
    if (remote) {
      this.s.room!.send({ t: "hit", kind, dmg: spec.dmg * att.def.power, stun: spec.stun, push: spec.push, launch: spec.launch, chip: spec.chip, x: att.x });
      this.fx.spark(pos, att.def.color, 14);
      return;
    }
    const r = def.takeHit(spec, att.x, att.def.power);
    att.meter = Math.min(100, att.meter + (r.blocked ? 3 : kind === "power" ? 6 : 9));
    this.onHitFx(att, def, r.blocked, r.crushed, r.dmg, kind, pos);
    if (att === this.me) {
      this.logMove("land", r.dmg);
      this.onEvent?.({ e: "land", kind, blocked: r.blocked });
    }
    if (def === this.me) {
      this.logMove("taken", r.dmg);
      if (r.blocked) this.onEvent?.({ e: "blocked" });
    }
    if (this.practiceRoom && def.hp < def.maxHp * 0.3) def.hp = def.maxHp; // training dummy never falls
    if (def.hp <= 0) {
      // PvP: only the knocked-out side's own client decides a KO (it owns that health bar)
      if (!this.s.room || def === this.me) void this.endRound(att === this.f[0] ? 0 : 1, "KO");
    }
  }

  private onHitFx(att: Fighter, def: Fighter, blocked: boolean, crushed: boolean, dmg: number, kind: string, pos: THREE.Vector3) {
    if (blocked) {
      this.fx.sBlock();
      this.fx.spark(pos, "#7ee0ff", 10);
      this.fx.floatText(pos, dmg > 1 ? `BLOCK -${dmg}` : "BLOCK", "block");
      return;
    }
    const heavy = kind !== "light";
    this.fx.sHit(heavy);
    this.fx.spark(pos, att.def.color, heavy ? 40 : 22);
    if (heavy) this.fx.ring(pos, att.def.color, kind === "upper" || kind === "power" || crushed ? 2.2 : 1.4);
    if (kind === "sweep" || kind === "upper") this.fx.dust(this.v.set(def.x, 0, 0.1), 16, 1.1);
    this.fx.floatText(pos, crushed ? `GUARD CRUSH -${dmg}` : String(dmg), kind === "upper" || kind === "power" || crushed ? "crit" : "");
    this.stage.addShake(heavy ? 0.22 : 0.08);
    if (kind === "upper" || crushed) this.stage.impact(0.85, 0.25, att.def.color);
    else if (kind === "power") this.stage.impact(0.6, 0.15, att.def.color);
    else if (heavy) this.stage.impact(0.45);
    else this.stage.impact(0.12);
    if (att === this.me) {
      this.hud.combo(att.combo + 1);
      this.comboT = 1.1;
    }
    // hit-stop
    this.slowmo = 0.15;
    setTimeout(() => (this.slowmo = this.phase === "roundEnd" ? this.slowmo : 1), heavy ? 90 : 45);
    void def;
  }

  // ======================================================================= on-chain move log
  /** 4 bytes per event: code, time since round start (1/10 s, u16), arg */
  private logMove(what: string, arg = 0) {
    const t = Math.min(65535, Math.round(this.roundT * 10));
    this.moves.push(MV[what] ?? 0, t >> 8, t & 255, Math.max(0, Math.min(255, Math.round(arg))));
  }

  private flushMoves(force = false) {
    if (!this.matchId) return;
    this.moveT = 0;
    // a position sample every batch, so an idle stretch still leaves a trace
    this.logMove("pos", Math.round((this.me.x + ARENA) * 25));
    if (!force && this.moves.length <= 4) {
      this.moves.length = 0;
      return;
    }
    const head = [1, this.round, (this.moveSeq >> 8) & 255, this.moveSeq & 255];
    this.moveSeq++;
    const batch = new Uint8Array([...head, ...this.moves]);
    this.moves.length = 0;
    this.s.backend.logMoves(this.matchId, batch);
  }

  // ======================================================================= networking
  private bindNet(room: Room) {
    this.offs.push(
      room.on((m) => {
        if (m.t === "state") {
          this.remoteTarget = m.x;
          this.remoteY = m.y ?? 0;
          this.remoteSpin = m.r ?? 0;
          this.opp.facing = m.f;
          this.opp.guard = m.g;
          this.opp.meter = m.m;
          this.opp.blocking = m.b;
          this.opp.hp = m.hp;
          if (this.opp.vanished !== !!m.v) {
            this.opp.vanished = !!m.v;
            this.opp.model.visible = !m.v;
            this.fx.spark(this.v.set(this.opp.x, 1.1, 0.1), this.opp.def.color, 30);
          }
          if (this.phase === "brawl" && m.a && m.a !== this.remoteAction && this.opp.state !== "hit") {
            this.remoteAction = m.a;
            const loop = m.a === "walk" || m.a === "stance" || m.a === "guard";
            const d = this.opp.play(m.a, 0.08, m.a === "walk" && Math.sign(this.remoteTarget - this.opp.x) !== this.opp.facing ? -0.9 : 1);
            this.opp.state = loop ? ((m.s as any) ?? "idle") : "attack";
            this.opp.stateT = 0;
            if (!loop) this.opp.attackDur = d + 0.5; // the rival's next state message ends it
          }
        } else if (m.t === "hit" && this.phase === "brawl") {
          const r = this.me.takeHit({ dmg: m.dmg, stun: m.stun, push: m.push, launch: m.launch, chip: m.chip }, m.x, 1, !!m.unblockable);
          room.send({ t: "hitAck", blocked: r.blocked, dmg: r.dmg, guard: this.me.guard, hp: this.me.hp });
          this.onHitFx(this.opp, this.me, r.blocked, r.crushed, r.dmg, m.kind, this.v.set(this.me.x, 1.3, 0.1).clone());
          this.logMove("taken", r.dmg);
          if (this.me.hp <= 0) void this.endRound(this.oppSide, "KO");
        } else if (m.t === "hitAck") {
          this.opp.guard = m.guard;
          this.opp.hp = m.hp;
          this.me.meter = Math.min(100, this.me.meter + (m.blocked ? 3 : 8));
          const pos = this.v.set(this.opp.x, 1.3, 0.1).clone();
          if (m.blocked) this.fx.floatText(pos, "BLOCK", "block");
          else {
            this.fx.floatText(pos, String(m.dmg));
            this.fx.sHit(m.dmg > 6);
            this.opp.play("hit", 0.04, 1.4);
            this.hud.combo(this.me.combo + 1);
            this.comboT = 1.1;
            this.logMove("land", m.dmg);
          }
        } else if (m.t === "power") {
          // the rival's power, as a visual (their client decides its hits)
          const spec = this.opp.power(m.kind);
          this.opp.x = m.x;
          this.opp.facing = m.f;
          this.powers.cast(this.opp, this.me, spec, true);
        } else if (m.t === "commit") {
          this.tryCommit(m.attacker, true);
        } else if (m.t === "round") {
          void this.endRound(m.result === 1 ? 0 : m.result === 2 ? 1 : -1, m.reason, true);
        } else if (m.t === "bye") {
          if (this.phase !== "over") this.end(true, false, "Opponent left the arena");
        }
      }),
    );
    room.onClose = () => {
      // closing my own connection (forfeit) also fires this: only a rival who vanished counts as a win
      if (this.phase !== "over" && !this.forfeiting) this.end(true, false, "Opponent disconnected");
    };
  }

  // ======================================================================= the Secret Commit
  /** a fighter with a full meter (and a Commit left) launches one */
  tryCommit(attacker: 0 | 1, fromNet = false) {
    if (this.phase !== "brawl") return false;
    const f = this.f[attacker];
    if (this.commitsLeft[attacker] <= 0) return false;
    if (!fromNet && (f.meter < 100 || f.state === "hit" || f.state === "ko" || f.vanished)) return false;
    if (this.s.room && !fromNet) this.s.room.send({ t: "commit", attacker });
    void this.runCommit(attacker);
    return true;
  }

  private async runCommit(attacker: 0 | 1) {
    this.phase = "commit";
    this.powers.clear();
    this.input.clear();
    this.hud.commitReady(false);
    this.hud.combo(0);
    const att = this.f[attacker];
    const def = this.f[1 - attacker];
    att.meter = 0;
    this.logMove("commit", attacker);
    for (const f of this.f) {
      f.ground();
      f.attack = undefined;
      f.queued = undefined;
      f.vanished = false;
      f.model.visible = true;
      f.blocking = false;
    }
    att.play("charge", 0.15);
    att.setState("clash");
    def.play("guard", 0.15);
    def.setState("clash");
    const mid = THREE.MathUtils.clamp((this.f[0].x + this.f[1].x) / 2, -ARENA + 1.2, ARENA - 1.2);
    this.f[0].x = mid - 1.1;
    this.f[1].x = mid + 1.1;
    this.f[0].facing = 1;
    this.f[1].facing = -1;
    this.remoteTarget = this.opp.x;
    this.stage.setOrbit(true);
    this.fx.sCommit();
    this.stage.addShake(0.3);
    this.stage.impact(0.7, 0.35, att.def.color);
    this.powers.seal(att.x, att.def.color);
    this.hud.banner("SECRET COMMIT", "red", 1100);
    this.heart = setInterval(() => this.fx.sHeart(), 900);
    await sleep(1100);

    const mySide = this.s.mySide;
    const role = attacker === mySide ? "attack" : "counter";
    const myRage = this.rage[mySide];
    const choice = await this.hud.pickCommit(role, myRage, this.practiceRoom ? 20 : COMMIT_SECONDS[role], att.def.name);
    this.fx.sSeal();
    const stageMsg = (m: string) => {
      this.hud.clashStage(m);
      this.hud.ticker(m);
    };
    let out: CommitOutcome;
    try {
      out = await this.s.backend.sealCommit(await this.s.matchId, mySide, attacker, choice.move, choice.bet, stageMsg);
    } catch (e: any) {
      console.error(e);
      this.hud.clashStage(`Seal failed: ${e?.shortMessage || e?.message || e}`);
      await sleep(2500);
      this.closeCommit();
      this.resumeBrawl();
      return;
    }
    if (out.txs) this.txs.push(...out.txs);
    if (this.phase !== "commit") return; // the match ended while we waited (disconnect / forfeit)

    // my side of the bookkeeping (Rage is private: tracked locally, never sent anywhere)
    const paid = Math.min(choice.bet, MAX_BET, myRage);
    const iWon = out.outcome === (mySide === 0 ? 2 : 1);
    this.rage[mySide] = Math.min(myRage - paid + 1 + (iWon ? 1 : 0), MAX_RAGE);
    this.commitsLeft[attacker]--;
    this.log.push({ attacker, round: this.round, myMove: choice.move, myBet: paid, oppMove: out.oppMove, oppBet: out.oppBet, outcome: out.outcome, damage: out.damage });

    const winnerSide = out.outcome === 2 ? 0 : out.outcome === 1 ? 1 : -1;
    const attackerWon = winnerSide === attacker;
    const head = winnerSide < 0 ? "DEFLECTED" : attackerWon ? `SECRET ${moveName(winnerSide === mySide ? choice.move : out.oppMove)}!`.replace("??", "STYLE") : "COUNTERED!";
    this.fx.sReveal();
    this.hud.clashReveal({
      me: { move: choice.move, bet: paid },
      opp: out.oppMove !== undefined ? { move: out.oppMove, bet: out.oppBet ?? 0 } : undefined,
      winner: winnerSide < 0 ? "none" : winnerSide === mySide ? "me" : "opp",
      head,
      sub: winnerSide < 0 ? "same style · no damage" : `${out.damage} damage to ${winnerSide === mySide ? this.opp.def.name : "you"} · verified by Zama KMS`,
    });
    this.hud.ticker("");
    await sleep(1400);
    this.hud.hideClash();
    this.hud.banner(head, winnerSide === mySide ? "gold" : "red", 1200);

    // ---- the execution
    if (winnerSide >= 0) {
      const ws = winnerSide as 0 | 1;
      const wMove = ws === mySide ? choice.move : out.oppMove;
      await this.execute(this.f[ws], this.f[(1 - ws) as 0 | 1], wMove, out.damage);
    } else {
      this.fx.sBlock();
      this.fx.spark(this.v.set(mid, 1.3, 0.1), "#ffffff", 70, 1.3);
      this.stage.impact(0.5, 0.2, "#ffffff");
      for (const f of this.f) {
        f.play("hit", 0.05, 1);
        f.x += f === this.f[0] ? -0.5 : 0.5;
      }
      await sleep(700);
    }
    this.closeCommit();
    if (this.practiceRoom) for (const f of this.f) if (f.hp < f.maxHp * 0.3) f.hp = f.maxHp;
    this.onEvent?.({ e: "commitDone", attacker });
    this.refreshHud();
    const ko = this.f.findIndex((f) => f.hp <= 0);
    if (ko >= 0) {
      this.phase = "brawl"; // endRound guards on phase
      void this.endRound(ko === 0 ? 1 : 0, "KO", true);
      return;
    }
    await sleep(500);
    this.resumeBrawl();
  }

  // ======================================================================= finisher cameras
  /** while set, the camera is directed (finisher) instead of framing the pair */
  private shot: { pos: THREE.Vector3; look: THREE.Vector3; rate: number; roll: number } | null = null;

  /**
   * The match-winning KO as a short directed sequence, one per fighter (named by `def.finisher`): letterbox,
   * slow motion, three shots — the blow landing low beside the loser, the fighter's own signature shot, then a
   * crane up to a hero shot of the winner over the fallen rival while the taunt plays.
   */
  private async finisherCam(w: Fighter, l: Fighter) {
    const dir = Math.sign(l.x - w.x) || 1; // from the winner toward the loser
    const mid = (w.x + l.x) / 2;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const shot = (pos: THREE.Vector3, look: THREE.Vector3, rate: number, roll = 0, snap = false) => {
      this.shot = { pos, look, rate, roll };
      if (snap) this.stage.snapCamera(pos, look);
    };
    const alive = () => this.phase === "roundEnd";
    this.stage.post.setCinematic(true, 0.35);
    this.input.clear();
    // 1 · the blow lands: snap low behind the loser, looking back up at the winner
    this.slowmo = 0.18;
    shot(V(l.x + dir * 2.3, 0.42, 1.9), V(mid, 1.15, 0), 2.5, 0, true);
    await sleep(850);
    if (!alive()) return this.endFinisher();
    // 2 · the signature shot
    const c = w.def.color;
    switch (w.def.id) {
      case 0: // IRONHAND · LAST STOP: dutch-angle push-in on the fist, a gold shockwave under the fallen
        shot(V(w.x + dir * 1.3, 0.85, 2.0), V(w.x, 1.5, 0), 3.2, -0.2 * dir, true);
        this.fx.ring(this.v.set(l.x, 0.05, 0), c, 3.2, true, 0.6);
        this.stage.addShake(0.35);
        break;
      case 1: // NYXA · SEALED SHUT: straight down from above, a violet glyph closing over the loser
        shot(V(mid + dir * 0.3, 7, 0.9), V(mid, 0, 0), 1.6, 0, true);
        this.fx.ring(this.v.set(l.x, 0.04, 0), c, 2.6, true, 0.9);
        this.fx.spark(this.v.set(l.x, 0.6, 0), c, 60, 0.8);
        break;
      case 2: // KORRAN · ERUPTION: ground level, the floor shaking, an ember column out of the fallen
        shot(V(mid, 0.28, 4.4), V(mid, 1.7, 0), 4);
        for (let k = 0; k < 4; k++) setTimeout(() => alive() && this.fx.spark(this.v.set(l.x, 0.3 + k * 0.5, 0), c, 40, 1.3), k * 140);
        this.fx.dust(this.v.set(l.x, 0.05, 0), 30, 1.8);
        this.stage.addShake(0.5);
        break;
      default: // HARMATTAN · DRY SEASON: a side dolly sweeping past through the dust
        shot(V(w.x - dir * 3.2, 1.25, 3.1), V(w.x, 1.2, 0), 2.5, 0, true);
        this.fx.dust(this.v.set(l.x, 0.05, 0), 26, 2.2);
        setTimeout(() => alive() && shot(V(l.x + dir * 3.2, 1.25, 3.1), V(l.x, 0.9, 0), 1.1), 120);
        break;
    }
    this.stage.impact(0.8, 0.4, c);
    await sleep(1100);
    if (!alive()) return this.endFinisher();
    // 3 · hero shot: crane up and back over the winner, the taunt in real time
    this.slowmo = 1;
    w.play("taunt", 0.3);
    w.setState("victory");
    shot(V(w.x - dir * 1.5, 2.3, 5.4), V(w.x + dir * 0.7, 1.05, 0), 1.4);
    await sleep(1500);
  }
  private endFinisher() {
    this.shot = null;
    this.slowmo = 1;
    this.stage.post.setCinematic(false);
  }

  /** the winner of a Secret Commit performs its sealed style on the loser */
  private async execute(w: Fighter, l: Fighter, move: number | undefined, damage: number) {
    const dir = Math.sign(l.x - w.x) || 1;
    this.slowmo = 0.6;
    if (move === 2) {
      // EVADE: vanish, reappear behind, roundhouse
      w.play("vanish", 0.05);
      await sleep(260);
      this.fx.sTeleport();
      this.fx.spark(this.v.set(w.x, 1.1, 0.1), "#9a6bff", 50);
      w.model.visible = false;
      await sleep(240);
      w.x = THREE.MathUtils.clamp(l.x + dir * 0.95, -ARENA, ARENA);
      if (Math.abs(w.x - l.x) < 0.6) w.x = l.x - dir * 0.95;
      w.facing = Math.sign(l.x - w.x) || 1;
      w.model.visible = true;
      this.fx.spark(this.v.set(w.x, 1.1, 0.1), "#9a6bff", 50);
      w.play("kick", 0.04);
      await sleep(260);
    } else if (move === 1) {
      // GRAB: lunge, clamp, haul over
      w.x = l.x - dir * 0.85;
      w.play("grab", 0.04);
      await sleep(420);
      this.fx.sThrow();
    } else {
      // STRIKE (or a sealed style we cannot see yet): close in and uppercut
      w.x = l.x - dir * 0.9;
      w.play("special", 0.04);
      await sleep(300);
    }
    l.facing = -w.facing;
    l.play("launch", 0.04, 0.9);
    l.setState("hit");
    l.stun = 1.3;
    l.hp = Math.max(0, l.hp - damage);
    this.fx.sHit(true);
    this.fx.spark(this.v.set(l.x, 1.4, 0.1), w.def.color, 90, 1.4);
    this.fx.floatText(this.v.set(l.x, 1.9, 0.1), `-${damage}`, "crit");
    this.stage.addShake(damage >= 30 ? 0.5 : 0.3);
    this.stage.impact(1, damage >= 30 ? 0.5 : 0.3, w.def.color);
    this.slowmo = 0.3;
    await sleep(500);
    this.slowmo = 1;
    this.hud.setHp(this.f.indexOf(l), l.hp, l.maxHp);
    await sleep(700);
  }

  private closeCommit() {
    if (this.heart) clearInterval(this.heart);
    this.heart = undefined;
    this.powers.unseal();
    this.hud.hideClash();
    this.hud.ticker("");
    this.stage.setOrbit(false);
  }

  private resumeBrawl() {
    if (this.phase === "over" || this.phase === "roundEnd") return;
    for (const f of this.f) {
      f.vanished = false;
      f.model.visible = true;
      if (f.state !== "ko") f.toIdle();
    }
    this.input.clear();
    this.refreshHud();
    this.hud.banner("FIGHT!", "red", 600);
    this.phase = "brawl";
  }

  // ======================================================================= end
  private async end(won: boolean, draw: boolean, note?: string) {
    if (this.phase === "over") return;
    this.phase = "over";
    this.closeCommit();
    this.hud.hideBanner();
    this.hud.hideTraining();
    this.hud.ticker(note ?? "");
    this.flushMoves(true);
    if (this.s.mode !== "training") this.s.backend.finishMatch(won && !draw);
    // the last round report settles the match on-chain. The results screen shows at once; only the decrypted
    // reveal there waits for this.
    const settled = Promise.race([Promise.allSettled(this.reports), sleep(120_000)]);
    this.resolveEnd?.({ won, draw, wins: [...this.wins] as [number, number], commits: this.log, txs: this.txs, matchId: this.matchId, note, settled });
  }

  /** training complete / quit */
  finishTraining() {
    void this.end(true, false, "Training complete");
  }

  async forfeit() {
    if (this.phase === "over" || this.forfeiting) return;
    // freeze the fight at once: nothing (an AI Commit, a round report) may be sent to a match being closed
    this.forfeiting = true;
    this.closeCommit();
    this.phase = "roundEnd";
    this.powers.clear();
    this.hud.commitReady(false);
    this.hud.ticker("Forfeiting on-chain…");
    try {
      if (this.matchId) await this.s.backend.forfeit(this.matchId);
    } catch (e) {
      console.warn(e);
    }
    this.s.room?.close();
    void this.end(false, false, "Forfeited");
  }

  dispose() {
    this.endFinisher();
    this.stage.busy = false;
    this.closeCommit();
    this.offs.forEach((o) => o());
    this.powers.dispose();
    this.f.forEach((f) => f.dispose(this.stage.scene));
    this.trails.forEach((t) => t.dispose(this.stage.scene));
    this.hud.show(false);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
