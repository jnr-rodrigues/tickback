import * as v from 'valibot';

const id = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be a kebab-case id'));
const int = v.pipe(v.number(), v.integer());
const ticks = v.pipe(int, v.minValue(0));
const positive = v.pipe(int, v.minValue(1));
const point = v.tuple([int, int]);
const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
/** A point inside a picture, as fractions of its width and height. */
const fraction2 = v.tuple([fraction, fraction]);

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
  /** Up to 8000 units a side: large maps scroll with a camera. */
  size: v.object({ w: v.pipe(positive, v.maxValue(8000)), h: v.pipe(positive, v.maxValue(8000)) }),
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
  /**
   * Named regions the game gives meaning to (bomb sites, capture points,
   * spawn rooms). The content system only checks them; rules read them.
   */
  areas: v.optional(
    v.array(v.object({ id, kind: id, polygon: v.pipe(v.array(point), v.minLength(3)) })),
    [],
  ),
  /**
   * Things placed on the map: barrels, crates, torches, trees. Visual only,
   * unless `solid`, then their footprint (x, y, w, h) blocks like a wall.
   */
  props: v.optional(
    v.array(
      v.object({
        kind: id,
        x: int,
        y: int,
        w: positive,
        h: positive,
        /** Degrees, for drawing. */
        rotation: v.optional(v.pipe(v.number(), v.minValue(-360), v.maxValue(360)), 0),
        solid: v.optional(v.boolean(), false),
      }),
    ),
    [],
  ),
  /** `point`: the map must look the same turned 180° around its centre (fair for both teams). */
  symmetry: v.optional(v.picklist(['point'])),
});

/** Walls plus the footprints of solid props: everything that blocks, as boxes. */
export function solidBoxes(map: GameMap): { x: number; y: number; w: number; h: number }[] {
  return [
    ...map.walls,
    ...map.props.filter((p) => p.solid).map(({ x, y, w, h }) => ({ x, y, w, h })),
  ];
}

/**
 * An ability. `kind` names a behaviour the game registers (the content
 * system knows none); the optional parameters mean what that kind says.
 */
export const AbilitySchema = v.object({
  id,
  name: v.pipe(v.string(), v.minLength(1)),
  kind: id,
  /** Ticks to regain one charge. */
  cooldownTicks: positive,
  /** Uses stored at once. */
  charges: v.optional(v.pipe(int, v.minValue(1), v.maxValue(5)), 1),
  /** How long the effect lasts (0 = instant). */
  durationTicks: v.optional(v.pipe(ticks, v.maxValue(1200)), 0),
  radius: v.optional(v.pipe(positive, v.maxValue(400))),
  speed: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(40))),
  amount: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(1000))),
});

/** A playable character: base stats and abilities (keys Q, E, ... in order). */
export const CharacterSchema = v.object({
  id,
  name: v.pipe(v.string(), v.minLength(1)),
  /** Position in the character list. Ties are broken by id. */
  slot: v.optional(v.pipe(int, v.minValue(1), v.maxValue(99)), 99),
  maxHp: v.optional(v.pipe(positive, v.maxValue(500)), 100),
  /** Movement speed multiplier. */
  speed: v.optional(v.pipe(v.number(), v.minValue(0.5), v.maxValue(1.5)), 1),
  abilities: v.pipe(v.array(id), v.minLength(1), v.maxLength(4)),
  /** Looks only (renderer). */
  look: v.optional(v.object({ accent: v.optional(v.pipe(v.string(), v.hexColor())) }), {}),
});

/** How a weapon looks. Renderer only: never part of the simulation or the fingerprint. */
export const LookSchema = v.object({
  id,
  /** The weapon this look applies to. */
  weapon: id,
  tracer: v.optional(
    v.object({
      color: v.optional(v.pipe(v.string(), v.hexColor())),
      width: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(10))),
      length: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(5))),
    }),
    {},
  ),
  muzzleFlash: v.optional(
    v.object({
      color: v.optional(v.pipe(v.string(), v.hexColor())),
      size: v.optional(v.pipe(v.number(), v.gtValue(0), v.maxValue(40))),
    }),
    {},
  ),
  /**
   * The weapon in the hands: a picture of it pointing up, drawn `length` map
   * units long along the aim, held at `grip` and firing from `muzzle` (both
   * fractions of the picture, 0–1 from its top-left). Swapping looks swaps
   * skins: renderers attach the picture to the character's hands.
   */
  sprite: v.optional(
    v.object({
      image: v.pipe(
        v.string(),
        v.regex(
          /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.(?:png|webp)$/,
          'must be a relative .png or .webp path',
        ),
      ),
      length: v.pipe(v.number(), v.gtValue(0), v.maxValue(200)),
      grip: fraction2,
      muzzle: fraction2,
      /** Held with one hand or two (how renderers pose the arms). */
      hands: v.optional(v.picklist(['one', 'two']), 'two'),
    }),
  ),
});

/** A weapon after validation, with defaults applied (see `WeaponSchema`). */
export type Weapon = v.InferOutput<typeof WeaponSchema>;
/** A map after validation: a visual layer for the renderer and a gameplay layer for the simulation. */
export type GameMap = v.InferOutput<typeof MapSchema>;
/** An ability after validation, with defaults applied. */
export type Ability = v.InferOutput<typeof AbilitySchema>;
/** A playable character after validation, with defaults applied. */
export type Character = v.InferOutput<typeof CharacterSchema>;
/** How a weapon looks, after validation. Renderer only. */
export type Look = v.InferOutput<typeof LookSchema>;

/** Every content kind and its schema. Folder names follow these keys (`maps/`, `weapons/`...). */
export const schemas = {
  weapons: WeaponSchema,
  maps: MapSchema,
  abilities: AbilitySchema,
  characters: CharacterSchema,
  looks: LookSchema,
} as const;
/** A content kind: `weapons`, `maps`, `abilities`, `characters` or `looks`. */
export type ContentKind = keyof typeof schemas;

const SINGULAR: Record<ContentKind, string> = {
  weapons: 'weapon',
  maps: 'map',
  abilities: 'ability',
  characters: 'character',
  looks: 'look',
};

/** Outcome of {@link validateContent}: ok, or readable issues (`path: message`). */
export type ValidationResult = { ok: true } | { ok: false; issues: string[] };

/** Checks one content item against its schema without throwing. */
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

/** Validates and returns an ability, with defaults applied. Throws on invalid data. */
export const parseAbility = (data: unknown): Ability => v.parse(AbilitySchema, data);
/** Validates and returns a character, with defaults applied. Throws on invalid data. */
export const parseCharacter = (data: unknown): Character => v.parse(CharacterSchema, data);
/** Validates and returns a weapon look, with defaults applied. Throws on invalid data. */
export const parseLook = (data: unknown): Look => v.parse(LookSchema, data);

/** A content file as found on disk. */
export interface ContentFile {
  /** Path used in messages, e.g. `content/maps/dunes.json`. */
  readonly path: string;
  /** The parsed JSON, not validated yet. */
  readonly data: unknown;
}

/** A problem found by {@link checkContent}, in a file and a place inside it. */
export interface ContentIssue {
  /** The file it was found in. */
  readonly path: string;
  /** Where in the file, e.g. `spawns[1]` (empty for the whole file). */
  readonly at: string;
  /** What is wrong, for a person to read. */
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
  const ids: { [K in ContentKind]?: Set<string> } = {};
  const refs: { path: string; at: string; kind: ContentKind; id: string }[] = [];
  for (const kind of Object.keys(schemas) as ContentKind[]) {
    const seen = new Map<string, string>();
    ids[kind] = new Set();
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
      ids[kind]?.add(item.id);
      if (kind === 'characters') {
        (item as Character).abilities.forEach((a, i) => {
          refs.push({ path: file.path, at: `abilities.${i}`, kind: 'abilities', id: a });
        });
      }
      if (kind === 'looks')
        refs.push({ path: file.path, at: 'weapon', kind: 'weapons', id: (item as Look).weapon });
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
  for (const r of refs) {
    if (!ids[r.kind]?.has(r.id)) {
      issues.push({ path: r.path, at: r.at, message: `unknown ${SINGULAR[r.kind]} "${r.id}"` });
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
  const areaIds = new Map<string, number>();
  map.areas.forEach((area, i) => {
    const first = areaIds.get(area.id);
    if (first !== undefined)
      issue(`areas.${i}.id`, `"${area.id}" is already used by areas.${first}`);
    else areaIds.set(area.id, i);
    area.polygon.forEach(([x, y], k) => {
      if (!inside(x, y))
        issue(`areas.${i}.polygon.${k}`, `(${x}, ${y}) is outside the ${w}×${h} map`);
    });
  });
  map.props.forEach((prop, i) => {
    if (prop.x < 0 || prop.y < 0 || prop.x + prop.w > w || prop.y + prop.h > h)
      issue(
        `props.${i}`,
        `prop (${prop.x}, ${prop.y}, ${prop.w}×${prop.h}) goes outside the ${w}×${h} map`,
      );
    if (!prop.solid) return;
    map.spawns.forEach(([x, y], k) => {
      if (x >= prop.x && x <= prop.x + prop.w && y >= prop.y && y <= prop.y + prop.h)
        issue(`spawns.${k}`, `(${x}, ${y}) is inside props.${i}`);
    });
  });
  if (map.symmetry === 'point') issues.push(...checkPointSymmetry(path, map));
  return issues;
}

/**
 * A point-symmetric map looks the same turned 180° around its centre: every
 * wall, solid prop, zone, area and pair of spawns has a mirrored twin.
 */
function checkPointSymmetry(path: string, map: GameMap): ContentIssue[] {
  const { w, h } = map.size;
  const issues: ContentIssue[] = [];
  const key = (b: { x: number; y: number; w: number; h: number }) => `${b.x},${b.y},${b.w},${b.h}`;
  const boxes = solidBoxes(map);
  const all = new Set(boxes.map(key));
  boxes.forEach((b, i) => {
    const twin = { x: w - b.x - b.w, y: h - b.y - b.h, w: b.w, h: b.h };
    if (!all.has(key(twin)))
      issues.push({
        path,
        at: `symmetry`,
        message: `box ${i} (${key(b)}) has no twin at (${key(twin)})`,
      });
  });
  const shape = (poly: readonly (readonly [number, number])[]) =>
    poly
      .map(([x, y]) => `${x},${y}`)
      .sort()
      .join(' ');
  const mirror = (poly: readonly (readonly [number, number])[]) =>
    shape(poly.map(([x, y]) => [w - x, h - y] as const));
  const zones = new Set(map.zones.map((z) => `${z.kind}:${shape(z.polygon)}`));
  map.zones.forEach((z, i) => {
    if (!zones.has(`${z.kind}:${mirror(z.polygon)}`))
      issues.push({ path, at: 'symmetry', message: `zones.${i} has no mirrored twin` });
  });
  const spawns = new Set(map.spawns.map(([x, y]) => `${x},${y}`));
  map.spawns.forEach(([x, y], i) => {
    if (!spawns.has(`${w - x},${h - y}`))
      issues.push({ path, at: 'symmetry', message: `spawns.${i} has no mirrored twin` });
  });
  return issues;
}
