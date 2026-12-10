import type { AttackKind } from "./fighter";

/** Keyboard + on-screen touch pad. Attacks are edge-triggered and buffered for one frame.
 *  J jab · K cross · L kick · U uppercut · I power 1 · O power 2 · Space Secret Commit (meter full) ·
 *  W jump (with A/D: front or back flip; any strike in the air is a flying kick) · S+L sweep. */
export class Input {
  left = false;
  right = false;
  /** W / ↑ held (the street walks into the depth with it; fights use it as an edge-triggered jump) */
  up = false;
  private keyBlock = false;
  private touchBlock = false;
  private stickBlock = false;
  get block() {
    return this.keyBlock || this.touchBlock || this.stickBlock;
  }
  set block(v: boolean) {
    this.keyBlock = v;
  }
  private pressed: AttackKind[] = [];
  private commitPressed = false;
  private jumpPressed = false;
  private stickUp = false;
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
      if (e.code === "KeyW" || e.code === "ArrowUp") this.up = true;
      if (!e.repeat && map[e.code]) this.pressed.push(map[e.code]);
      if (!e.repeat && (e.code === "KeyW" || e.code === "ArrowUp") && this.enabled) this.jumpPressed = true;
      if (!e.repeat && e.code === "Space" && this.enabled) {
        this.commitPressed = true;
        e.preventDefault();
      }
      this.keys[e.code]?.();
    });
    window.addEventListener("blur", () => this.releaseAll());
    window.addEventListener("keyup", (e) => {
      if (e.code === "KeyA" || e.code === "ArrowLeft") this.left = false;
      if (e.code === "KeyD" || e.code === "ArrowRight") this.right = false;
      if (e.code === "KeyS" || e.code === "ArrowDown") this.block = false;
      if (e.code === "KeyW" || e.code === "ArrowUp") this.up = false;
    });
  }

  onKey(code: string, fn: () => void) {
    this.keys[code] = fn;
  }

  /**
   * On-screen gamepad (phones, landscape): a floating thumb-stick on the left (slide to walk, pull down
   * to block) and arcade face buttons on the right. Every control is multi-touch and uses pointer capture,
   * so a thumb can slide off a button without leaving it stuck down.
   */
  bindTouch(root: HTMLElement) {
    const buzz = (ms: number) => navigator.vibrate?.(ms);
    const stick = root.querySelector<HTMLElement>(".stick");
    const knob = stick?.querySelector<HTMLElement>(".knob");
    if (stick && knob) {
      let id = -1,
        cx = 0,
        cy = 0;
      const set = (dx: number, dy: number) => {
        const r = Math.min(1, Math.hypot(dx, dy) / 46);
        const a = Math.atan2(dy, dx);
        knob.style.transform = `translate(${Math.cos(a) * r * 34}px, ${Math.sin(a) * r * 34}px)`;
        const l = dx < -14,
          rt = dx > 14,
          bl = dy > 24 && Math.abs(dy) > Math.abs(dx) * 0.7,
          upNow = dy < -28 && Math.abs(dy) > Math.abs(dx) * 0.55;
        // flick the stick up to jump; up-and-toward / up-and-away somersaults
        if (upNow && !this.stickUp) {
          this.jumpPressed = true;
          buzz(10);
        }
        this.stickUp = upNow;
        stick.classList.toggle("u", upNow);
        if (l !== this.left || rt !== this.right) buzz(4);
        this.left = l;
        this.right = rt;
        this.stickBlock = bl;
        stick.classList.toggle("l", l);
        stick.classList.toggle("r", rt);
        stick.classList.toggle("d", bl);
      };
      stick.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (id !== -1) return;
        id = e.pointerId;
        stick.setPointerCapture(id);
        const b = stick.getBoundingClientRect();
        cx = b.left + b.width / 2;
        cy = b.top + b.height / 2;
        stick.classList.add("on");
        set(e.clientX - cx, e.clientY - cy);
      });
      stick.addEventListener("pointermove", (e) => {
        if (e.pointerId === id) set(e.clientX - cx, e.clientY - cy);
      });
      const up = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        stick.classList.remove("on", "l", "r", "d", "u");
        this.stickUp = false;
        knob.style.transform = "";
        this.left = this.right = this.stickBlock = false;
      };
      stick.addEventListener("pointerup", up);
      stick.addEventListener("pointercancel", up);
    }
    root.querySelectorAll<HTMLElement>("[data-k=block]").forEach((el) => {
      const on = (e: PointerEvent) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        this.touchBlock = true;
        el.classList.add("on");
        buzz(6);
      };
      const off = (e: PointerEvent) => {
        e.preventDefault();
        this.touchBlock = false;
        el.classList.remove("on");
      };
      el.addEventListener("pointerdown", on);
      el.addEventListener("pointerup", off);
      el.addEventListener("pointercancel", off);
    });
    root.querySelectorAll<HTMLElement>("[data-commit]").forEach((el) =>
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.commitPressed = true;
        buzz(18);
      }),
    );
    root.querySelectorAll<HTMLElement>("[data-atk]").forEach((el) => {
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.pressed.push(el.dataset.atk as AttackKind);
        el.classList.add("on");
        buzz(9);
        setTimeout(() => el.classList.remove("on"), 120);
      });
    });
    // never let a long-press open the context menu / text selection over the pad
    root.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  takeAttack(): AttackKind | undefined {
    return this.pressed.shift();
  }

  takeJump() {
    const j = this.jumpPressed;
    this.jumpPressed = false;
    return j;
  }

  takeCommit() {
    const c = this.commitPressed;
    this.commitPressed = false;
    return c;
  }

  clear() {
    this.pressed.length = 0;
    this.commitPressed = false;
    this.jumpPressed = false;
  }

  /** drop every held direction (pause, losing focus) so nothing stays stuck down */
  releaseAll() {
    this.left = this.right = this.up = false;
    this.keyBlock = this.touchBlock = this.stickBlock = false;
    this.clear();
  }
}
