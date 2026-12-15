import type { RollbackGame } from '@tickback/netcode';
import {
  type Aabb,
  type Angle,
  clampCircleToBounds,
  type Fixed,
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
import { abilityKinds, inField } from './abilities.js';
import type { AbilityConfig, ArenaConfig, CharacterConfig, WeaponConfig } from './config.js';
import { abilitiesOf, aimOf, BUTTON, characterOf, pressed, weaponOf } from './input.js';

/** A timed effect on a player. `a` and `b` are kind-specific integers. */
export interface StatusState {
  kind: number;
  ttl: number;
  a: number;
  b: number;
}

/** A timed area on the map (smoke, slow field...). */
export interface FieldState {
  kind: number;
  owner: number;
  x: number;
  y: number;
  radius: number;
  ttl: number;
  /** Speed multiplier for others inside (Q16.16; 1.0 = no effect). */
  factor: number;
}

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
  /** Index in `config.characters`. */
  character: number;
  /** Charges left per ability. */
  charges: number[];
  /** Ticks until the next charge per ability (0 = full or idle). */
  recharge: number[];
  /** Ability buttons held last tick, to fire abilities on press only. */
  held: number;
  statuses: StatusState[];
}

export interface BulletState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: number;
  ttl: number;
  damage: number;
  /** Weapon slot that fired it (the renderer styles tracers by weapon). */
  weapon: number;
}

export interface ArenaState {
  frame: number;
  rng: number;
  players: PlayerState[];
  bullets: BulletState[];
  fields: FieldState[];
  /** The team that won (-1 while the match goes on; in 1v1, team = player). The match freezes once set. */
  winner: number;
}

/** 1/√2 in Q16.16, for diagonal movement. */
const DIAGONAL = 46341;

/** Wall candidates from the grid, reused by every query (steps never overlap). */
const near: number[] = [];

/**
 * Pushes a player out of the walls in list order, each push starting where the
 * last one left them: the same result as a loop over every wall. Only walls
 * near the player are tested; after a push, the grid is asked again around the
 * new spot, since later walls may now be in reach.
 */
export function pushOutOfWalls(config: ArenaConfig, x: Fixed, y: Fixed): [Fixed, Fixed] {
  const r = config.playerRadius;
  config.wallGrid.query(x - r, y - r, x + r, y + r, near);
  for (let k = 0, last = -1; k < near.length; k++) {
    const w = near[k] as number;
    if (w <= last) continue;
    last = w;
    const out = resolveCircleAabb(x, y, r, config.walls[w] as Aabb);
    if (out) {
      x = out.x;
      y = out.y;
      config.wallGrid.query(x - r, y - r, x + r, y + r, near);
      k = -1;
    }
  }
  return [x, y];
}

export function createArenaState(config: ArenaConfig, players: number, seed = 1): ArenaState {
  return {
    frame: 0,
    rng: seed | 0,
    players: Array.from({ length: players }, (_, i) => spawnPlayer(config, i, players, 0, 0)),
    bullets: [],
    fields: [],
    winner: -1,
  };
}

/** Team of a player: the first half of the players is team 0, the rest team 1 (the matchmaker's order too). */
export const teamOf = (player: number, players: number): number => (player < players / 2 ? 0 : 1);

/**
 * Where a player spawns. Maps list spawns alternating sides (team 0, team 1,
 * team 0...): the k-th member of team t takes spawn 2k + t. In 1v1 that is
 * simply spawn 0 and spawn 1.
 */
function spawnPoint(
  config: ArenaConfig,
  player: number,
  players: number,
): readonly [number, number] {
  const team = teamOf(player, players);
  const member = team === 0 ? player : player - Math.ceil(players / 2);
  return config.spawns[(2 * member + team) % config.spawns.length] as readonly [number, number];
}

const characterOfPlayer = (config: ArenaConfig, p: PlayerState) =>
  config.characters[p.character] as CharacterConfig;

function spawnPlayer(
  config: ArenaConfig,
  index: number,
  players: number,
  score: number,
  character: number,
): PlayerState {
  const [x, y] = spawnPoint(config, index, players);
  const c = config.characters[character] as CharacterConfig;
  return {
    x,
    y,
    aim: 0,
    hp: c.maxHp,
    weapon: 0,
    ammo: config.weapons.map((w) => w.magazine),
    equip: 0,
    reload: 0,
    cooldown: 0,
    respawn: 0,
    score,
    character,
    charges: c.abilities.map((a) => a.charges),
    recharge: c.abilities.map(() => 0),
    held: 0,
    statuses: [],
  };
}

export function stepArena(config: ArenaConfig, s: ArenaState, inputs: readonly number[]): void {
  if (s.winner >= 0) {
    s.frame++;
    return;
  }
  for (let i = 0; i < s.players.length; i++) {
    const p = s.players[i] as PlayerState;
    const bits = inputs[i] ?? 0;

    // Character choice: during warm-up (respawn in place) or while dead (next spawn).
    const pick = characterOf(bits);
    const canPick = s.frame < config.warmupTicks || p.respawn > 0;
    if (canPick && pick >= 0 && pick < config.characters.length && pick !== p.character) {
      if (p.respawn > 0) p.character = pick;
      else s.players[i] = spawnPlayer(config, i, s.players.length, p.score, pick);
      continue;
    }

    if (p.respawn > 0) {
      p.respawn--;
      if (p.respawn === 0)
        s.players[i] = spawnPlayer(config, i, s.players.length, p.score, p.character);
      continue;
    }

    p.aim = aimOf(bits);
    const character = characterOfPlayer(config, p);
    const dx = (pressed(bits, BUTTON.right) ? 1 : 0) - (pressed(bits, BUTTON.left) ? 1 : 0);
    const dy = (pressed(bits, BUTTON.down) ? 1 : 0) - (pressed(bits, BUTTON.up) ? 1 : 0);

    // Abilities: recharge, then fire on press (not while held).
    const buttons = abilitiesOf(bits);
    character.abilities.forEach((ability, k) => {
      stepCharges(p, k, ability);
      const pressedNow = (buttons & (1 << k)) !== 0 && (p.held & (1 << k)) === 0;
      if (!pressedNow || (p.charges[k] as number) === 0) return;
      const ok = abilityKinds.at(ability.kind).activate({
        config,
        state: s,
        player: p,
        index: i,
        ability,
        kind: ability.kind,
        move: [dx, dy],
      });
      if (!ok) return;
      p.charges[k] = (p.charges[k] as number) - 1;
      if (p.recharge[k] === 0) p.recharge[k] = ability.cooldownTicks;
    });
    p.held = buttons;

    // Movement (or a status that takes it over), then collision against walls and bounds.
    let forced: readonly [number, number] | null = null;
    for (const st of p.statuses) forced ??= abilityKinds.at(st.kind).move?.(st) ?? null;
    if (forced || dx !== 0 || dy !== 0) {
      let mx: number;
      let my: number;
      if (forced) {
        [mx, my] = forced;
      } else {
        let speed = dx !== 0 && dy !== 0 ? fxMul(config.playerSpeed, DIAGONAL) : config.playerSpeed;
        speed = fxMul(speed, character.speed);
        speed = fxMul(speed, terrainSpeed(config, p.x, p.y));
        speed = fxMul(speed, fieldSpeed(s, i, p.x, p.y));
        mx = dx * speed;
        my = dy * speed;
      }
      const [x, y] = pushOutOfWalls(config, (p.x + mx) | 0, (p.y + my) | 0);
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
            weapon: p.weapon,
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

    // Statuses run out.
    for (const st of p.statuses) st.ttl--;
    p.statuses = p.statuses.filter((st) => st.ttl > 0);
  }

  // Fields run out.
  for (const f of s.fields) f.ttl--;
  s.fields = s.fields.filter((f) => f.ttl > 0);

  // Bullets: sweep the whole step against walls and players, so fast
  // bullets never tunnel through thin targets. Array order keeps this deterministic.
  const alive: BulletState[] = [];
  const hitRadius = config.playerRadius + config.bulletRadius;
  for (const b of s.bullets) {
    let wallT = -1;
    for (const w of config.wallGrid.querySegment(b.x, b.y, b.vx, b.vy, near)) {
      const t = segmentAabb(b.x, b.y, b.vx, b.vy, config.walls[w] as Aabb);
      if (t >= 0 && (wallT < 0 || t < wallT)) wallT = t;
    }
    let target = -1;
    let targetT = -1;
    for (let j = 0; j < s.players.length; j++) {
      const p = s.players[j] as PlayerState;
      // No friendly fire: bullets pass through teammates.
      if (p.respawn > 0 || teamOf(j, s.players.length) === teamOf(b.owner, s.players.length))
        continue;
      const t = segmentCircle(b.x, b.y, b.vx, b.vy, p.x, p.y, hitRadius);
      if (t >= 0 && (targetT < 0 || t < targetT)) {
        target = j;
        targetT = t;
      }
    }
    if (target >= 0 && (wallT < 0 || targetT <= wallT)) {
      const victim = s.players[target] as PlayerState;
      let damage = b.damage;
      for (const st of victim.statuses) {
        const absorb = abilityKinds.at(st.kind).absorb;
        if (absorb && damage > 0) damage = absorb(st, damage);
      }
      victim.statuses = victim.statuses.filter((st) => st.ttl > 0);
      victim.hp -= damage;
      if (victim.hp <= 0) {
        victim.hp = 0;
        victim.respawn = config.respawnTicks;
        const shooter = s.players[b.owner] as PlayerState;
        shooter.score++;
        const team = teamOf(b.owner, s.players.length);
        if (config.scoreToWin > 0 && s.winner < 0 && teamScore(s, team) >= config.scoreToWin)
          s.winner = team;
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

/** Kills of a whole team. */
export function teamScore(s: Readonly<ArenaState>, team: number): number {
  let total = 0;
  s.players.forEach((p, i) => {
    if (teamOf(i, s.players.length) === team) total += p.score;
  });
  return total;
}

function stepCharges(p: PlayerState, k: number, ability: AbilityConfig): void {
  if ((p.recharge[k] as number) === 0) return;
  p.recharge[k] = (p.recharge[k] as number) - 1;
  if (p.recharge[k] !== 0) return;
  p.charges[k] = (p.charges[k] as number) + 1;
  if ((p.charges[k] as number) < ability.charges) p.recharge[k] = ability.cooldownTicks;
}

/** Speed multiplier from other players' fields covering (x, y). */
function fieldSpeed(s: ArenaState, me: number, x: number, y: number): number {
  let speed = 1 << FX_SHIFT;
  for (const f of s.fields) {
    if (f.owner === me || !inField(f, x, y)) continue;
    const factor = abilityKinds.at(f.kind).speedFactor?.(f);
    if (factor !== undefined) speed = fxMul(speed, factor);
  }
  return speed;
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
    players: s.players.map((p) => ({
      ...p,
      ammo: [...p.ammo],
      charges: [...p.charges],
      recharge: [...p.recharge],
      statuses: p.statuses.map((st) => ({ ...st })),
    })),
    bullets: s.bullets.map((b) => ({ ...b })),
    fields: s.fields.map((f) => ({ ...f })),
    winner: s.winner,
  };
}

/** Every list is written with its length first, so different shapes never hash alike. */
export function hashArena(s: ArenaState): number {
  const w: number[] = [s.frame, s.rng, s.winner, s.players.length];
  const list = (xs: readonly number[]) => w.push(xs.length, ...xs);
  for (const p of s.players) {
    w.push(p.x, p.y, p.aim, p.hp, p.weapon, p.equip, p.reload, p.cooldown, p.respawn, p.score);
    w.push(p.character, p.held);
    list(p.ammo);
    list(p.charges);
    list(p.recharge);
    w.push(p.statuses.length);
    for (const st of p.statuses) w.push(st.kind, st.ttl, st.a, st.b);
  }
  w.push(s.bullets.length);
  for (const b of s.bullets) w.push(b.x, b.y, b.vx, b.vy, b.owner, b.ttl, b.damage, b.weapon);
  w.push(s.fields.length);
  for (const f of s.fields) w.push(f.kind, f.owner, f.x, f.y, f.radius, f.ttl, f.factor);
  return fnv1aWords(Int32Array.from(w));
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
