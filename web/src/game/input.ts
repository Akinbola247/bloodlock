import type { AttackKind } from "./fighter";

/** Keyboard + on-screen touch pad. Attacks are edge-triggered and buffered for one frame.
 *  J jab · K cross · L kick · U uppercut · I power 1 · O power 2 · Space Secret Commit (meter full). */
export class Input {
  left = false;
  right = false;
  block = false;
  private pressed: AttackKind[] = [];
  private commitPressed = false;
  /** everything the player did this frame, for the training checklist and the on-chain move log */
  onAction?: (a: string) => void;
  enabled = true;
  private keys: Record<string, () => void> = {};

  constructor() {
    const map: Record<string, AttackKind> = { KeyJ: "light", KeyK: "heavy", KeyL: "kick", KeyU: "upper", KeyI: "p1", KeyO: "p2" };
    window.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.code === "KeyA" || e.code === "ArrowLeft") this.left = true;
      if (e.code === "KeyD" || e.code === "ArrowRight") this.right = true;
      if (e.code === "KeyS" || e.code === "ArrowDown") this.block = true;
      if (!e.repeat && map[e.code]) this.pressed.push(map[e.code]);
      if (!e.repeat && e.code === "Space" && this.enabled) {
        this.commitPressed = true;
        e.preventDefault();
      }
      this.keys[e.code]?.();
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "KeyA" || e.code === "ArrowLeft") this.left = false;
      if (e.code === "KeyD" || e.code === "ArrowRight") this.right = false;
      if (e.code === "KeyS" || e.code === "ArrowDown") this.block = false;
    });
  }

  onKey(code: string, fn: () => void) {
    this.keys[code] = fn;
  }

  bindTouch(root: HTMLElement) {
    const hold = (sel: string, set: (v: boolean) => void) => {
      const el = root.querySelector<HTMLElement>(sel);
      if (!el) return;
      const on = (e: Event) => {
        e.preventDefault();
        set(true);
        el.classList.add("on");
      };
      const off = (e: Event) => {
        e.preventDefault();
        set(false);
        el.classList.remove("on");
      };
      el.addEventListener("pointerdown", on);
      el.addEventListener("pointerup", off);
      el.addEventListener("pointerleave", off);
      el.addEventListener("pointercancel", off);
    };
    hold("[data-k=left]", (v) => (this.left = v));
    hold("[data-k=right]", (v) => (this.right = v));
    hold("[data-k=block]", (v) => (this.block = v));
    root.querySelectorAll<HTMLElement>("[data-commit]").forEach((el) =>
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.commitPressed = true;
      }),
    );
    root.querySelectorAll<HTMLElement>("[data-atk]").forEach((el) => {
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.pressed.push(el.dataset.atk as AttackKind);
        el.classList.add("on");
        setTimeout(() => el.classList.remove("on"), 120);
      });
    });
  }

  takeAttack(): AttackKind | undefined {
    return this.pressed.shift();
  }

  takeCommit() {
    const c = this.commitPressed;
    this.commitPressed = false;
    return c;
  }

  clear() {
    this.pressed.length = 0;
    this.commitPressed = false;
  }
}
