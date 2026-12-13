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
  spread: ticks,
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
