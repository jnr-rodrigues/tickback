import * as v from 'valibot';

const id = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be a kebab-case id'));
const int = v.pipe(v.number(), v.integer());
const ticks = v.pipe(int, v.minValue(0));
const positive = v.pipe(int, v.minValue(1));
const point = v.tuple([int, int]);

/** Gameplay stats of a weapon. Looks (skins) live elsewhere and never reach the simulation. */
export const WeaponSchema = v.object({
  id,
  name: v.pipe(v.string(), v.minLength(1)),
  damage: positive,
  fireIntervalTicks: positive,
  magazine: positive,
  reloadTicks: ticks,
  /** Half-width of the random spread cone, in degrees. */
  spread: ticks,
  /** Bullets per shot (a scattergun fires several). */
  pellets: v.optional(v.pipe(int, v.minValue(1), v.maxValue(16)), 1),
  /** Bullet speed in map units per tick. */
  bulletSpeed: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(40)), 9),
  /** How many ticks a bullet flies before it disappears. */
  rangeTicks: v.optional(v.pipe(positive, v.maxValue(600)), 80),
  /** Position in the weapon list (key 1, 2, ...). Ties are broken by id. */
  slot: v.optional(v.pipe(int, v.minValue(1), v.maxValue(9)), 9),
  /** Ticks to draw this weapon after switching to it. */
  equipTicks: v.optional(v.pipe(ticks, v.maxValue(300)), 20),
});

/** A map: a visual layer (renderer only) and gameplay zones (simulation). */
export const MapSchema = v.object({
  id,
  name: v.pipe(v.string(), v.minLength(1)),
  size: v.object({ w: positive, h: positive }),
  visual: v.object({ tileset: id, weather: v.optional(id), lighting: v.optional(id) }),
  spawns: v.pipe(v.array(point), v.minLength(2)),
  /** Solid boxes that block movement and bullets. */
  walls: v.optional(v.array(v.object({ x: int, y: int, w: positive, h: positive })), []),
  zones: v.optional(
    v.array(
      v.object({
        kind: id,
        effect: v.object({
          speed: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(4))),
        }),
        polygon: v.pipe(v.array(point), v.minLength(3)),
      }),
    ),
    [],
  ),
});

export type Weapon = v.InferOutput<typeof WeaponSchema>;
export type GameMap = v.InferOutput<typeof MapSchema>;

export const schemas = { weapons: WeaponSchema, maps: MapSchema } as const;
export type ContentKind = keyof typeof schemas;

export type ValidationResult = { ok: true } | { ok: false; issues: string[] };

export function validateContent(kind: ContentKind, data: unknown): ValidationResult {
  const result = v.safeParse(schemas[kind], data);
  if (result.success) return { ok: true };
  return {
    ok: false,
    issues: result.issues.map((i) => `${v.getDotPath(i) ?? '(root)'}: ${i.message}`),
  };
}

/** Validates and returns a weapon, with defaults applied. Throws on invalid data. */
export const parseWeapon = (data: unknown): Weapon => v.parse(WeaponSchema, data);

/** Validates and returns a map, with defaults applied. Throws on invalid data. */
export const parseMap = (data: unknown): GameMap => v.parse(MapSchema, data);

/** A content file as found on disk. */
export interface ContentFile {
  /** Path used in messages, e.g. `content/maps/dunes.json`. */
  readonly path: string;
  readonly data: unknown;
}

export interface ContentIssue {
  readonly path: string;
  /** Where in the file, e.g. `spawns[1]` (empty for the whole file). */
  readonly at: string;
  readonly message: string;
}

const baseName = (path: string) =>
  path
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.json$/, '') ?? path;

/**
 * Validates a whole content set: each file against its schema, then the
 * rules a schema cannot express (ids unique and equal to the file name,
 * spawns inside the map and outside walls, walls and zones inside the map).
 */
export function checkContent(
  files: { readonly [K in ContentKind]?: readonly ContentFile[] },
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const kind of Object.keys(schemas) as ContentKind[]) {
    const seen = new Map<string, string>();
    for (const file of files[kind] ?? []) {
      const result = v.safeParse(schemas[kind], file.data);
      if (!result.success) {
        for (const i of result.issues) {
          issues.push({ path: file.path, at: v.getDotPath(i) ?? '', message: i.message });
        }
        continue;
      }
      const item = result.output;
      const other = seen.get(item.id);
      if (other)
        issues.push({
          path: file.path,
          at: 'id',
          message: `"${item.id}" is already used by ${other}`,
        });
      seen.set(item.id, file.path);
      if (baseName(file.path) !== item.id) {
        issues.push({
          path: file.path,
          at: 'id',
          message: `must match the file name ("${baseName(file.path)}")`,
        });
      }
      if (kind === 'maps') issues.push(...checkMap(file.path, item as GameMap));
    }
  }
  return issues;
}

function checkMap(path: string, map: GameMap): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const { w, h } = map.size;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= w && y <= h;
  const issue = (at: string, message: string): void => {
    issues.push({ path, at, message });
  };

  map.walls.forEach((wall, i) => {
    if (wall.x < 0 || wall.y < 0 || wall.x + wall.w > w || wall.y + wall.h > h) {
      issue(
        `walls.${i}`,
        `wall (${wall.x}, ${wall.y}, ${wall.w}×${wall.h}) goes outside the ${w}×${h} map`,
      );
    }
  });
  map.spawns.forEach(([x, y], i) => {
    if (!inside(x, y)) {
      issue(`spawns.${i}`, `(${x}, ${y}) is outside the ${w}×${h} map`);
      return;
    }
    const j = map.walls.findIndex((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (j >= 0) issue(`spawns.${i}`, `(${x}, ${y}) is inside walls.${j}`);
  });
  map.zones.forEach((zone, i) => {
    zone.polygon.forEach(([x, y], k) => {
      if (!inside(x, y))
        issue(`zones.${i}.polygon.${k}`, `(${x}, ${y}) is outside the ${w}×${h} map`);
    });
  });
  return issues;
}
