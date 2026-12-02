import { z } from 'zod';

/** The ship models a Unit can fly in the Mission Universe, by the names of their files. */
export const SHIP_MODELS = [
  'Bob',
  'Challenger',
  'Dispatcher',
  'Executioner',
  'Imperial',
  'Insurgent',
  'Omen',
  'Pancake',
  'Spitfire',
  'Striker',
  'Zenith',
] as const;

/** The colours every ship model is painted in. */
export const SHIP_COLOURS = ['Blue', 'Green', 'Orange', 'Purple', 'Red'] as const;

export type ShipModel = (typeof SHIP_MODELS)[number];
export type ShipColour = (typeof SHIP_COLOURS)[number];

/** The ship a Unit flies, when the Commander chose one; without it the ship follows the name. */
export const unitShipSchema = z.object({
  model: z.enum(SHIP_MODELS, { error: 'Pick one of the ship models' }),
  colour: z.enum(SHIP_COLOURS, { error: 'Pick one of the ship colours' }),
});

export type UnitShip = z.infer<typeof unitShipSchema>;
