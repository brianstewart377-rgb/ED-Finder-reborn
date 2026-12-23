// What a port sells, in words. The plan and what Plan says of it are recorded
// (each file's own "source").
import { describe, expect, it } from 'vitest';
import type {
  PlanCatalogueV1,
  PlanEvaluationV1,
  PlanPortGoodsV1,
} from '$lib/api/client';
import catalogueFile from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import recorded from './__fixtures__/plan-goods-real.json';
import {
  closeWords,
  decidesHelp,
  goodsTable,
  listed,
  notSold,
  opensWords,
  perhapsLines,
  readWords,
  soldGroups,
  systemShop,
} from './goods';

const catalogue = {
  ...catalogueFile,
  ...recorded.catalogue,
} as unknown as PlanCatalogueV1;
const table = goodsTable(catalogue)!;
const check = evaluated.answer as unknown as PlanEvaluationV1;
const ports = recorded.goods.after_plan as PlanPortGoodsV1[];
const portOf = (id: string) => ports.find((port) => port.site_id === id)!;
const economiesOf = (id: string) =>
  check.economies.after_plan.find((port) => port.site_id === id)!.economies;
const names = (goods: readonly { name: string }[]) =>
  goods.map((good) => good.name);

describe('what a port sells', () => {
  it('says nothing for an API that sends no goods', () => {
    expect(goodsTable(null)).toBeNull();
    expect(goodsTable(catalogueFile as unknown as PlanCatalogueV1)).toBeNull();
    expect(table.goods).toHaveLength(55);
  });

  it('puts every good under one heading, for every port of a real plan', () => {
    for (const port of ports) {
      const economies = economiesOf(port.site_id);
      const place = evaluated.request.sites.find(
        (site) => site.site_id === port.site_id,
      )!.slot_kind as 'orbital' | 'surface';
      const all = [
        ...soldGroups(port, table, place, economies).flatMap((group) =>
          names(group.goods),
        ),
        ...perhapsLines(port, table, place, economies).map(
          (line) => line.good.name,
        ),
        ...names(
          table.goods.filter((good) => port.too_close.includes(good.symbol)),
        ),
        ...notSold(port, table, place, economies).flatMap((line) =>
          names(line.goods),
        ),
      ];
      expect(all).toHaveLength(55);
      expect(new Set(all).size).toBe(55);
    }
  });

  it('puts a good with the strongest economy that makes it', () => {
    // A ground outpost: Refinery 120, Industrial 90, Tourism 60 and more.
    const groups = soldGroups(
      portOf('site-08'),
      table,
      'surface',
      economiesOf('site-08'),
    );
    expect(groups.map((group) => group.economy).slice(0, 2)).toEqual([
      'Refinery',
      'Industrial',
    ]);
    expect(names(groups[0].goods)).toEqual(
      expect.arrayContaining(['Aluminium', 'CMM Composite', 'Steel']),
    );
    expect(names(groups[1].goods)).toContain('Power Generators');
    expect(names(groups[0].goods)).not.toContain('Insulating Membrane');
  });

  it('gives every perhaps its figure and what is in doubt', () => {
    const lines = perhapsLines(
      portOf('site-08'),
      table,
      'surface',
      economiesOf('site-08'),
    );
    const chances = lines.flatMap((line) =>
      line.chance ? [Number(line.chance.split(' ')[0])] : [],
    );
    expect(chances).toEqual([...chances].sort((a, b) => b - a));
    expect(lines.find((line) => line.good.symbol === 'battleweapons')).toEqual(
      expect.objectContaining({
        chance: null,
        why: 'only under Anarchy, Communism, Confederacy or Dictatorship',
      }),
    );
    for (const line of lines) expect(line.why.length).toBeGreaterThan(10);
  });

  it('says why a good is not sold', () => {
    const orbit = notSold(
      portOf('site-01'),
      table,
      'orbital',
      economiesOf('site-01'),
    );
    const ground = orbit.find((line) => line.why.startsWith('Only ports on'))!;
    expect(names(ground.goods)).toEqual([
      'Ceramic Composites',
      'CMM Composite',
      'Emergency Power Cells',
      'Muon Imager',
    ]);
    expect(
      notSold(
        portOf('site-08'),
        table,
        'surface',
        economiesOf('site-08'),
      ).flatMap((line) =>
        line.why === 'Only ports in orbit sell' ? names(line.goods) : [],
      ),
    ).toEqual(['Animal Meat', 'Fish', 'Insulating Membrane']);
  });

  it('speaks up only where second place is close', () => {
    // Military and Tourism both at 60.
    expect(closeWords(portOf('site-02'), economiesOf('site-02'))).toBe(
      'Military and Tourism are level for second place.',
    );
    expect(closeWords(portOf('site-08'), economiesOf('site-08'))).toBeNull();
    expect(
      closeWords({ ...portOf('site-08'), lead: 5 }, economiesOf('site-08')),
    ).toBe(
      'Industrial is 5 points ahead of Tourism: enough, until one more build for Tourism.',
    );
  });

  it('names what opens a market, by the catalogue', () => {
    expect(opensWords(table.openers!, catalogue.facilities)).toBe(
      'A Comm Station or Relay Station at this body opens it, or a Space Bar, Outpost hub or Tourist installation anywhere in the system.',
    );
  });

  it('says where it is from, and never how much', () => {
    expect(readWords(table.read)).toBe(
      'From 6,810 real ports, read 10 December to 22 December 2026.',
    );
    expect(decidesHelp(table.read)).toContain('two strongest economies');
    expect([
      listed(['A']),
      listed(['A', 'B']),
      listed(['A', 'B', 'C']),
    ]).toEqual(['A', 'A and B', 'A, B and C']);
  });
});

describe('the whole system as one shop', () => {
  it('puts each good in one list, with the ports that sell it', () => {
    const shop = systemShop(ports, table);
    expect(shop.sold.length + shop.perhaps.length + shop.none.length).toBe(55);
    const steel = shop.sold.find((line) => line.good.symbol === 'steel')!;
    expect(steel.sells).toEqual(
      ports
        .filter((port) => port.sells.includes('steel'))
        .map((port) => port.site_id),
    );
    // No port of this plan may be sure to have weapons; one might.
    expect(shop.perhaps.map((line) => line.good.symbol)).toContain(
      'battleweapons',
    );
  });

  it('leaves out a port whose market is closed', () => {
    const open = systemShop(ports, table).sold.length;
    const shut = systemShop(
      ports.map((port) => ({ ...port, market: false })),
      table,
    );
    expect(open).toBeGreaterThan(30);
    expect([shut.sold, shut.perhaps]).toEqual([[], []]);
    expect(shut.none).toHaveLength(55);
  });
});
