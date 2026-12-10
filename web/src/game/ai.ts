import type { Fighter, AttackKind } from "./fighter";

/** movement (-1/0/1), block, an attack, a Secret Commit, and a jump: the stick direction (0 = straight up) */
export type Intent = { move: number; block: boolean; attack?: AttackKind; commit?: boolean; jump?: number };

/**
 * Ladder AI. Difficulty grows with the floor: faster reactions, more blocks, longer combos, smarter use of
 * powers at range, and — once its meter is full — its own Secret Commits.
 */
export class AI {
  private think = 0;
  private wantBlock = 0;
  private commitWait = 0;
  /** training dummy: stands still unless a lesson needs it to act */
  passive = false;
  /** training lessons: "attack" = walk in and throw jabs to block, "commit" = launch a Secret Commit to counter */
  drill: "" | "attack" | "commit" = "";
  private drillT = 0;
  constructor(private floor: number) {}

  get level() {
    return Math.min(1, 0.25 + this.floor * 0.1);
  }

  /** returns movement intent (-1/0/1), block flag, an attack to throw and whether to launch a Secret Commit */
  update(me: Fighter, foe: Fighter, dt: number, commitsLeft: number): Intent {
    this.think -= dt;
    this.wantBlock -= dt;
    if (this.passive) return this.lesson(me, foe, dt, commitsLeft);
    const dist = Math.abs(foe.x - me.x);
    const toward = Math.sign(foe.x - me.x);
    let move = 0;
    let attack: AttackKind | undefined;

    // in the air: the flying kick when the rival is in reach on the way down
    if (me.airborne) {
      if (!me.airAttacked && dist < 1.75 && me.vy < 3 && Math.random() < 0.08 + this.level * 0.12) return { move: 0, block: false, attack: "air" };
      return { move: 0, block: false };
    }
    // anti-air: a rival dropping in eats an uppercut
    if (foe.y > 0.35 && dist < 1.7 && me.state !== "attack" && Math.random() < 0.02 + this.level * 0.06) return { move: 0, block: false, attack: "upper" };

    // react to incoming attacks (better bosses read powers from across the pit too)
    const incoming = foe.state === "attack" && (dist < 1.9 || (foe.attack === "p1" || foe.attack === "p2"));
    if (incoming && Math.random() < this.level * 0.09) {
      // a projectile can be jumped; a flurry up close can be escaped with a back flip
      const proj = (foe.attack === "p1" || foe.attack === "p2") && dist > 2.2;
      if (proj && Math.random() < 0.25 + this.level * 0.35) return { move: 0, block: false, jump: Math.random() < 0.5 ? toward : 0 };
      if (!proj && dist < 1.4 && Math.random() < 0.15) return { move: 0, block: false, jump: -toward };
      this.wantBlock = 0.35 + this.level * 0.3;
    }

    // a full meter is a Secret Commit — the boss waits for an opening, then seals one
    if (me.meter >= 100 && commitsLeft > 0 && me.state !== "attack" && me.state !== "hit") {
      this.commitWait -= dt;
      if (this.commitWait <= 0) {
        this.commitWait = 1.5 + Math.random() * 3;
        if (Math.random() < 0.35 + this.level * 0.4) return { move: 0, block: false, commit: true };
      }
    }

    if (this.think <= 0) {
      this.think = 0.18 + (1 - this.level) * 0.35 + Math.random() * 0.15;
      if (dist > 3 && Math.random() < 0.25 + this.level * 0.35) {
        // zone from range with a projectile / ranged power
        attack = me.canUse("p1") ? "p1" : me.canUse("p2") && Math.random() < 0.5 ? "p2" : undefined;
      }
      // close the gap from the air now and then
      if (!attack && dist > 2 && dist < 3.6 && Math.random() < 0.05 + this.level * 0.08) return { move: 0, block: false, jump: Math.random() < 0.6 ? toward : 0 };
      if (!attack) {
        if (dist > 1.5) move = toward;
        else if (dist < 0.9) move = Math.random() < 0.4 ? -toward : 0;
      }
      if (!attack && dist < 1.7 && me.state !== "attack") {
        const r = Math.random();
        if (r < 0.1 && me.canUse("p2")) attack = "p2";
        else if (r < 0.42) attack = "light";
        else if (r < 0.62) attack = "kick";
        else if (r < 0.74) attack = "heavy";
        else if (r < 0.81) attack = "sweep";
        else if (r < 0.87 + this.level * 0.05) attack = "upper";
      }
    } else if (dist > 1.5 && dist < 3.2) move = toward;

    // chain a follow-up sometimes
    if (me.state === "attack" && me.attack !== "p1" && me.attack !== "p2" && Math.random() < this.level * 0.04) attack = Math.random() < 0.6 ? "light" : "heavy";

    return { move, block: this.wantBlock > 0, attack };
  }

  private lesson(me: Fighter, foe: Fighter, dt: number, commitsLeft: number): Intent {
    const dist = Math.abs(foe.x - me.x);
    const toward = Math.sign(foe.x - me.x);
    this.drillT -= dt;
    if (this.drill === "commit" && commitsLeft > 0 && me.state !== "hit" && me.state !== "attack" && this.drillT <= 0) {
      me.meter = 100;
      this.drillT = 2;
      return { move: 0, block: false, commit: true };
    }
    if (this.drill === "attack") {
      if (dist > 1.25) return { move: toward, block: false };
      if (this.drillT <= 0 && me.state !== "attack" && me.state !== "hit") {
        this.drillT = 1.3;
        return { move: 0, block: false, attack: "light" };
      }
    }
    return { move: 0, block: false };
  }

  /** what the AI seals in a practice Secret Commit (Ranked bosses use FHE.randEuint8 on-chain instead) */
  seal(rage: number) {
    return { move: Math.floor(Math.random() * 3), bet: Math.floor(Math.random() * (Math.min(4, rage) + 1)) };
  }
}
