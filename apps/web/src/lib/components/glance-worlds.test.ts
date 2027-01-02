import { describe, expect, it } from 'vitest';
import type { BuildBody, SystemDetailBody } from '$lib/api/client';
import type { MapNode } from '$lib/system-map/tree';
import {
  buildsOf,
  inGameOrder,
  kindOf,
  roomWords,
  standing,
  worldOf,
  worldWords,
} from './glance-worlds';

const node = (short: string, more: Partial<MapNode> = {}): MapNode =>
  ({
    id: short,
    short,
    type: 'planet',
    bodyClass: 'Rocky body',
    children: [],
    members: [],
    rings: [],
    ringWords: null,
    ...more,
  }) as unknown as MapNode;
const body = (bodyKey: string, isLandable: boolean, life = 0) =>
  ({
    bodyKey,
    isLandable,
    signals: life ? [{ signalType: 'biological', count: life }] : [],
  }) as unknown as SystemDetailBody;
const room = (id: string, ground_slots: number) =>
  ({ id, ground_slots, has_life: false }) as unknown as BuildBody;

// A gas giant with three moons, two of them a pair; the pair's own record hangs
// them twice, as the tree of a real system does.
const [b, c] = [node('8 b'), node('8 c', { bodyClass: 'Icy body' })];
const giant = node('8', {
  bodyClass: 'Class I gas giant',
  ringWords: 'icy ring',
  children: [
    node('8 b + 8 c', { type: 'barycentre', members: [b, c], children: [c] }),
    node('8 a'),
  ],
});
const bodies = [
  body('8', false),
  body('8 a', true),
  body('8 b', true, 2),
  body('8 c', false),
];

describe('the row of worlds', () => {
  it('has each body once, and a pair as its two', () => {
    expect(standing(giant.children).map(({ short }) => short)).toEqual([
      '8 b',
      '8 c',
      '8 a',
    ]);
  });

  it('is in the game’s order, where 10 comes after 9', () => {
    expect(
      inGameOrder(['10', '4', '3', '16', '9'].map((one) => node(one))).map(
        ({ short }) => short,
      ),
    ).toEqual(['3', '4', '9', '10', '16']);
  });

  it('says what it is, how much fits with its moons, and what is special', () => {
    const world = worldOf(giant, bodies, [
      room('8', 0),
      room('8 a', 3),
      room('8 b', 1),
      room('8 c', 0),
    ]);
    expect(world.moons.map((moon) => moon.node.short)).toEqual([
      '8 a',
      '8 b',
      '8 c',
    ]);
    expect(kindOf(giant)).toBe('Gas giant');
    expect(buildsOf(world)).toBe(4);
    expect(roomWords(world)).toBe('4 builds');
    expect(worldWords(world)).toBe(
      'Class I gas giant with an icy ring. 3 moons, 2 to land on. Room for 3 ground builds on 8 a and 1 ground build on 8 b. Life on 8 b',
    );
  });

  it('never calls a body orbit only where nobody knows how much fits', () => {
    expect(roomWords(worldOf(giant, bodies, null))).toBe('can land');
    expect(roomWords(worldOf(node('5'), [body('5', false)], null))).toBe(
      'orbit only',
    );
  });

  it('calls what goes round a star no moon', () => {
    const star = node('16', { type: 'star', children: [node('16 a')] });
    expect(worldWords(worldOf(star, [body('16 a', true)], null))).toContain(
      '1 body round it',
    );
  });
});
