import Peer, { type DataConnection } from "peerjs";

/** Peer-to-peer room for Versus mode (WebRTC data channel, PeerJS public broker for signalling).
 *  No game server: each player is authoritative over their own fighter; hits are reported by the
 *  attacker and applied by the defender. The decisive Clashes are settled by the contract. */
export type NetMsg =
  | { t: "hello"; fighter: number; address?: string; ranked: boolean; name?: string }
  | { t: "match"; matchId: string }
  | { t: "ready" }
  | { t: "state"; x: number; f: number; s: string; a?: string; g: number; m: number; b: boolean; hp: number; v?: boolean }
  /** attacker → defender: "I hit you with this" (the defender is authoritative over its own health) */
  | { t: "hit"; kind: string; dmg: number; stun: number; push: number; launch?: boolean; chip?: number; x: number; unblockable?: boolean }
  | { t: "hitAck"; blocked: boolean; dmg: number; guard: number; hp: number }
  /** a power left my hands: the rival's client plays it as a visual */
  | { t: "power"; kind: "p1" | "p2"; x: number; f: number }
  /** I launched a Secret Commit (attacker = my side) */
  | { t: "commit"; attacker: 0 | 1 }
  /** practice commit-reveal of the sealed choice */
  | { t: "seal"; h: string }
  | { t: "reveal"; move: number; bet: number; salt: string }
  /** a round ended (KO: sent by the knocked-out side; time: by the host) */
  | { t: "round"; result: 1 | 2 | 3; reason: "KO" | "TIME" }
  | { t: "rematch" }
  | { t: "bye" };

const PREFIX = "bloodlock-v1-";
/** messages that are awaited with next(): kept until consumed, so an early arrival is never lost */
const BUFFERED = new Set<NetMsg["t"]>(["hello", "match", "ready", "seal", "reveal"]);

export class Room {
  peer!: Peer;
  conn?: DataConnection;
  code = "";
  isHost = false;
  private handlers: ((m: NetMsg) => void)[] = [];
  /** handshake / commit-reveal messages nobody was waiting for yet (the rival can be a few ms ahead of us) */
  private inbox: NetMsg[] = [];
  private guestWaiters: (() => void)[] = [];
  onClose?: () => void;

  static newCode() {
    const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
  }

  host(): Promise<string> {
    this.isHost = true;
    this.code = Room.newCode();
    return new Promise((res, rej) => {
      this.peer = new Peer(PREFIX + this.code);
      this.peer.on("open", () => res(this.code));
      this.peer.on("error", rej);
      this.peer.on("connection", (c) => {
        if (this.conn) return c.close();
        this.attach(c);
        c.on("open", () => this.guestWaiters.splice(0).forEach((w) => w()));
      });
    });
  }

  join(code: string): Promise<void> {
    this.isHost = false;
    this.code = code.toUpperCase().trim();
    return new Promise((res, rej) => {
      this.peer = new Peer();
      this.peer.on("error", rej);
      this.peer.on("open", () => {
        const c = this.peer.connect(PREFIX + this.code, { reliable: true });
        c.on("open", () => res());
        c.on("error", rej);
        this.attach(c);
      });
      setTimeout(() => rej(new Error("Room not found or host offline")), 15000);
    });
  }

  waitForGuest(): Promise<void> {
    return new Promise((res) => {
      if (this.conn?.open) return res();
      this.guestWaiters.push(res);
    });
  }

  private attach(c: DataConnection) {
    this.conn = c;
    c.on("data", (d) => {
      const m = d as NetMsg;
      if (BUFFERED.has(m.t)) {
        this.inbox.push(m);
        if (this.inbox.length > 32) this.inbox.shift();
      }
      [...this.handlers].forEach((h) => h(m));
    });
    c.on("close", () => this.onClose?.());
  }

  on(h: (m: NetMsg) => void) {
    this.handlers.push(h);
    return () => (this.handlers = this.handlers.filter((x) => x !== h));
  }

  /** resolve with the first message of a type */
  next<T extends NetMsg["t"]>(t: T, timeoutMs = 0): Promise<Extract<NetMsg, { t: T }>> {
    return new Promise((res, rej) => {
      const take = (m: NetMsg) => {
        const i = this.inbox.indexOf(m);
        if (i >= 0) this.inbox.splice(i, 1);
        res(m as any);
      };
      const early = this.inbox.find((m) => m.t === t);
      if (early) return take(early);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const off = this.on((m) => {
        if (m.t === t) {
          off();
          if (timer) clearTimeout(timer);
          take(m);
        }
      });
      if (timeoutMs) timer = setTimeout(() => (off(), rej(new Error(`timeout waiting for ${t}`))), timeoutMs);
    });
  }

  send(m: NetMsg) {
    if (this.conn?.open) this.conn.send(m);
  }

  close() {
    try {
      this.send({ t: "bye" });
      this.conn?.close();
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
  }
}

export async function commitHash(move: number, bet: number, salt: string) {
  const d = new TextEncoder().encode(`${move}:${bet}:${salt}`);
  const h = await crypto.subtle.digest("SHA-256", d);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}
