import type { RollbackGame } from '@tickback/netcode';
import {
  type Angle,
  clampCircleToBounds,
  FX_SHIFT,
  fnv1aWords,
  fxDirection,
  fxMul,
  pointInPolygon,
  resolveCircleAabb,
  rngSpread,
  segmentAabb,
  segmentCircle,
} from '@tickback/sim';
import type { ArenaConfig, WeaponConfig } from './config.js';
import { aimOf, BUTTON, pressed, weaponOf } from './input.js';

export interface PlayerState {
  x: number;
  y: number;
  aim: Angle;
  hp: number;
  /** Current weapon slot. */
  weapon: number;
  /** Rounds left in each weapon's magazine (each weapon keeps its own). */
  ammo: number[];
  /** Frames until the current weapon is drawn and can fire. */
  equip: number;
  /** Frames left until the magazine is full again (0 = not reloading). */
  reload: number;
  /** Frames until the weapon can fire again. */
  cooldown: number;
  /** Frames until respawn (0 = alive). */
  respawn: number;
  score: number;
}

export interface BulletState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: number;
  ttl: number;
  damage: number;
}

export interface ArenaState {
  frame: number;
  rng: number;
  players: PlayerState[];
  bullets: BulletState[];
}

/** 1/√2 in Q16.16, for diagonal movement. */
const DIAGONAL = 46341;

export function createArenaState(config: ArenaConfig, players: number, seed = 1): ArenaState {
  return {
    frame: 0,
    rng: seed | 0,
    players: Array.from({ length: players }, (_, i) => spawnPlayer(config, i, 0)),
    bullets: [],
  };
}

function spawnPlayer(config: ArenaConfig, index: number, score: number): PlayerState {
  const [x, y] = config.spawns[index % config.spawns.length] as readonly [number, number];
  return {
    x,
    y,
    aim: 0,
    hp: config.maxHp,
    weapon: 0,
    ammo: config.weapons.map((w) => w.magazine),
    equip: 0,
    reload: 0,
    cooldown: 0,
    respawn: 0,
    score,
  };
}

export function stepArena(config: ArenaConfig, s: ArenaState, inputs: readonly number[]): void {
  for (let i = 0; i < s.players.length; i++) {
    const p = s.players[i] as PlayerState;
    const bits = inputs[i] ?? 0;

    if (p.respawn > 0) {
      p.respawn--;
      if (p.respawn === 0) s.players[i] = spawnPlayer(config, i, p.score);
      continue;
    }

    p.aim = aimOf(bits);

    // Movement, then collision against walls and arena bounds.
    const dx = (pressed(bits, BUTTON.right) ? 1 : 0) - (pressed(bits, BUTTON.left) ? 1 : 0);
    const dy = (pressed(bits, BUTTON.down) ? 1 : 0) - (pressed(bits, BUTTON.up) ? 1 : 0);
    if (dx !== 0 || dy !== 0) {
      let speed = dx !== 0 && dy !== 0 ? fxMul(config.playerSpeed, DIAGONAL) : config.playerSpeed;
      speed = fxMul(speed, terrainSpeed(config, p.x, p.y));
      let x = (p.x + dx * speed) | 0;
      let y = (p.y + dy * speed) | 0;
      for (const wall of config.walls) {
        const out = resolveCircleAabb(x, y, config.playerRadius, wall);
        if (out) {
          x = out.x;
          y = out.y;
        }
      }
      const clamped = clampCircleToBounds(x, y, config.playerRadius, config.width, config.height);
      p.x = clamped.x;
      p.y = clamped.y;
    }

    // Weapon switch: cancels a reload; the new weapon needs its equip time.
    const wanted = weaponOf(bits);
    if (wanted >= 0 && wanted < config.weapons.length && wanted !== p.weapon) {
      p.weapon = wanted;
      p.reload = 0;
      p.equip = (config.weapons[wanted] as WeaponConfig).equipTicks;
    }
    const w = config.weapons[p.weapon] as WeaponConfig;
    let ammo = p.ammo[p.weapon] as number;

    // Weapon timers.
    if (p.equip > 0) p.equip--;
    if (p.cooldown > 0) p.cooldown--;
    if (p.reload > 0) {
      p.reload--;
      if (p.reload === 0) ammo = w.magazine;
    }
    if (pressed(bits, BUTTON.reload) && p.reload === 0 && ammo < w.magazine) {
      p.reload = w.reloadTicks;
    }
    if (pressed(bits, BUTTON.fire) && p.cooldown === 0 && p.reload === 0 && p.equip === 0) {
      if (ammo > 0) {
        const muzzle = (config.playerRadius + config.bulletRadius + 65536) | 0;
        for (let k = 0; k < w.pellets; k++) {
          const [cx, cy] = fxDirection(p.aim + rngSpread(s, w.spread));
          s.bullets.push({
            x: (p.x + fxMul(cx, muzzle)) | 0,
            y: (p.y + fxMul(cy, muzzle)) | 0,
            vx: fxMul(cx, w.bulletSpeed),
            vy: fxMul(cy, w.bulletSpeed),
            owner: i,
            ttl: w.rangeTicks,
            damage: w.damage,
          });
        }
        ammo--;
        p.cooldown = w.fireIntervalTicks;
        if (ammo === 0) p.reload = w.reloadTicks;
      } else {
        p.reload = w.reloadTicks;
      }
    }
    p.ammo[p.weapon] = ammo;
  }

  // Bullets: sweep the whole step against walls and players, so fast
  // bullets never tunnel through thin targets. Array order keeps this deterministic.
  const alive: BulletState[] = [];
  const hitRadius = config.playerRadius + config.bulletRadius;
  for (const b of s.bullets) {
    let wallT = -1;
    for (const wall of config.walls) {
      const t = segmentAabb(b.x, b.y, b.vx, b.vy, wall);
      if (t >= 0 && (wallT < 0 || t < wallT)) wallT = t;
    }
    let target = -1;
    let targetT = -1;
    for (let j = 0; j < s.players.length; j++) {
      const p = s.players[j] as PlayerState;
      if (j === b.owner || p.respawn > 0) continue;
      const t = segmentCircle(b.x, b.y, b.vx, b.vy, p.x, p.y, hitRadius);
      if (t >= 0 && (targetT < 0 || t < targetT)) {
        target = j;
        targetT = t;
      }
    }
    if (target >= 0 && (wallT < 0 || targetT <= wallT)) {
      const victim = s.players[target] as PlayerState;
      victim.hp -= b.damage;
      if (victim.hp <= 0) {
        victim.hp = 0;
        victim.respawn = config.respawnTicks;
        (s.players[b.owner] as PlayerState).score++;
      }
      continue;
    }
    if (wallT >= 0) continue;
    b.x = (b.x + b.vx) | 0;
    b.y = (b.y + b.vy) | 0;
    b.ttl--;
    if (b.ttl <= 0 || b.x < 0 || b.y < 0 || b.x >= config.width || b.y >= config.height) continue;
    alive.push(b);
  }
  s.bullets = alive;
  s.frame++;
}

/** Speed multiplier of the terrain under (x, y): zones multiply, so overlaps stack. */
export function terrainSpeed(config: ArenaConfig, x: number, y: number): number {
  const ux = x >> FX_SHIFT;
  const uy = y >> FX_SHIFT;
  let speed = 1 << FX_SHIFT;
  for (const zone of config.zones) {
    if (pointInPolygon(ux, uy, zone.polygon)) speed = fxMul(speed, zone.speed);
  }
  return speed;
}

export function cloneArena(s: ArenaState): ArenaState {
  return {
    frame: s.frame,
    rng: s.rng,
    players: s.players.map((p) => ({ ...p, ammo: [...p.ammo] })),
    bullets: s.bullets.map((b) => ({ ...b })),
  };
}

const PLAYER_FIELDS = 11;
const BULLET_FIELDS = 7;

export function hashArena(s: ArenaState): number {
  let size = 3 + s.bullets.length * BULLET_FIELDS;
  for (const p of s.players) size += PLAYER_FIELDS + 1 + p.ammo.length;
  const words = new Int32Array(size);
  let k = 0;
  words[k++] = s.frame;
  words[k++] = s.rng;
  words[k++] = s.bullets.length;
  for (const p of s.players) {
    words[k++] = p.x;
    words[k++] = p.y;
    words[k++] = p.aim;
    words[k++] = p.hp;
    words[k++] = p.weapon;
    words[k++] = p.equip;
    words[k++] = p.reload;
    words[k++] = p.cooldown;
    words[k++] = p.respawn;
    words[k++] = p.score;
    words[k++] = 0x7a11; // separator, so ammo lists of different lengths never collide
    words[k++] = p.ammo.length;
    for (const a of p.ammo) words[k++] = a;
  }
  for (const b of s.bullets) {
    words[k++] = b.x;
    words[k++] = b.y;
    words[k++] = b.vx;
    words[k++] = b.vy;
    words[k++] = b.owner;
    words[k++] = b.ttl;
    words[k++] = b.damage;
  }
  return fnv1aWords(words);
}

/** The arena as a rollback game. */
export function arenaGame(config: ArenaConfig, players: number): RollbackGame<ArenaState> {
  return {
    players,
    step: (s, inputs) => stepArena(config, s, inputs),
    clone: cloneArena,
    hash: hashArena,
  };
}
