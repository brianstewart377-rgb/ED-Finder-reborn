// Undo and redo for Plan: the steps kept, and the words that say what each
// change was, on a real system's real fifty-site plan (see the fixture's
// `source`), changed the ways the page changes it.
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import {
  HISTORY_LIMIT,
  describeChange,
  historyShortcut,
  isTextField,
  planKey,
  pushHistory,
  renamedSite,
  type ChangeWords,
  type HistoryEntry,
} from './history';
import { locationLabel, resolvePlanLocations } from './locations';
import {
  abandonPlan,
  moveSiteTo,
  removeSite,
  replacePlan,
  setSlotCount,
  updateSite,
  type PlannerModel,
  type PlannerSite,
} from './model';

const bodies = real.bodies as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const locations = resolvePlanLocations(bodies);
const model: PlannerModel = {
  system_id64: bodies.system_id64,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const facilityName = (id: string) =>
  facilities.find((item) => item.id === id)?.name ?? id;
const words: ChangeWords = {
  site: (site) => site.name || facilityName(site.facility_id),
  facility: facilityName,
  body: (ref) => locationLabel(ref, locations, bodies, real.system_name),
};
const say = (after: PlannerModel, before = model) =>
  describeChange(before, after, words);
// The plan's last step: a planned build.
const last = model.sites.at(-1)!;
const lastName = words.site(last);

describe('what a change was, in words', () => {
  it('names a build added or removed', () => {
    expect(say(removeSite(model, last.site_id))).toBe(`${lastName} removed`);
    expect(say(model, removeSite(model, last.site_id))).toBe(
      `${lastName} added`,
    );
    const twoGone = removeSite(
      removeSite(model, last.site_id),
      model.sites.at(-2)!.site_id,
    );
    expect(say(twoGone)).toBe('2 builds removed');
    expect(say(model, twoGone)).toBe('2 builds added');
  });

  it('says abandoning removed every build', () => {
    const planned: PlannerModel = {
      ...model,
      sites: model.sites.map((site) => ({ ...site, status: 'planned' })),
    };
    expect(say(abandonPlan(planned), planned)).toBe('Every build removed');
  });

  it('names a build renamed, its status changed, moved, or its facility changed', () => {
    const named = updateSite(model, last.site_id, { name: 'Kilo Echo' });
    expect(say(named)).toBe(`${lastName} renamed to Kilo Echo`);
    expect(say(model, named)).toBe(`Kilo Echo renamed to ${lastName}`);
    expect(say(updateSite(model, last.site_id, { status: 'building' }))).toBe(
      `${lastName} marked as being built`,
    );
    const elsewhere = locations.find(
      (location) => location.body_ref !== last.body_ref,
    )!;
    expect(
      say(updateSite(model, last.site_id, { body_ref: elsewhere.body_ref })),
    ).toBe(`${lastName} moved to ${words.body(elsewhere.body_ref)}`);
    const other = facilities.find(
      (facility) =>
        facility.id !== last.facility_id &&
        facility.allowed_location === 'orbital',
    )!;
    expect(
      say(
        updateSite(model, last.site_id, {
          facility_id: other.id,
          slot_kind: 'orbital',
        }),
      ),
    ).toBe(`${lastName} changed to ${other.name}`);
    expect(
      say(
        updateSite(model, last.site_id, {
          name: 'Kilo Echo',
          status: 'building',
        }),
      ),
    ).toBe('Kilo Echo changed');
  });

  it('names a layout chosen or cleared, and a facility changed with its layout', () => {
    // The last step is a planned Dodecahedron.
    expect(last.facility_id).toBe('dodecahedron_t3');
    const chosen = updateSite(model, last.site_id, { layout: 'dec_truss' });
    expect(say(chosen)).toBe(`${lastName} layout set to Dec truss`);
    expect(say(model, chosen)).toBe(`${lastName} layout cleared`);
    // Raven's "dodec" is the no-truss Dodecahedron.
    expect(
      say(updateSite(chosen, last.site_id, { layout: 'dodec' }), chosen),
    ).toBe(`${lastName} layout set to No truss`);
    const other = facilities.find((item) => item.id === 'coriolis_station')!;
    expect(
      say(updateSite(chosen, last.site_id, { facility_id: other.id }), chosen),
    ).toBe(`${lastName} changed to ${other.name}`);
    expect(renamedSite(model, chosen)).toBeNull();
    expect(planKey(chosen)).not.toBe(planKey(model));
  });

  it('names a build moved in the order, and two neighbours swapped', () => {
    const before = model.sites.at(-2)!;
    expect(say(moveSiteTo(model, last.site_id, model.sites.length - 2))).toBe(
      `${words.site(before)} and ${lastName} swapped in the build order`,
    );
    // The last planned build taken five places up.
    const at = model.sites.length - 1;
    const moved = moveSiteTo(model, last.site_id, at - 5);
    expect(moved.sites.findIndex((site) => site.site_id === last.site_id)).toBe(
      at - 5,
    );
    expect(say(moved)).toBe(`${lastName} moved in the build order`);
  });

  it('names a slot count set, or set to unknown', () => {
    const ref = '396321843994895897';
    expect(say(setSlotCount(model, ref, 'orbital', 3))).toBe(
      `Orbital slots on ${words.body(ref)} set to 3`,
    );
    expect(say(setSlotCount(model, ref, 'surface', 2))).toBe(
      `Surface slots on ${words.body(ref)} set to 2`,
    );
    expect(say(setSlotCount(model, ref, 'orbital', null))).toBe(
      `Orbital slots on ${words.body(ref)} set to unknown`,
    );
    expect(
      say(
        setSlotCount(setSlotCount(model, ref, 'orbital', 3), ref, 'surface', 2),
      ),
    ).toBe('Slot counts changed');
  });

  it('says nothing of its own for a whole plan replaced, which its caller names', () => {
    const empty: PlannerModel = { ...model, sites: [], slots: {} };
    expect(say(replacePlan(empty, model), empty)).toBeNull();
    expect(say(model)).toBeNull();
  });

  it('tells a name typed letter by letter from any other change', () => {
    const k = updateSite(model, last.site_id, { name: 'K' });
    const ki = updateSite(k, last.site_id, { name: 'Ki' });
    expect(renamedSite(model, k)).toBe(last.site_id);
    expect(renamedSite(k, ki)).toBe(last.site_id);
    expect(renamedSite(model, removeSite(model, last.site_id))).toBeNull();
    expect(
      renamedSite(
        model,
        updateSite(model, last.site_id, { status: 'building' }),
      ),
    ).toBeNull();
    expect(
      renamedSite(
        model,
        moveSiteTo(model, last.site_id, model.sites.length - 2),
      ),
    ).toBeNull();
  });
});

describe('the steps kept', () => {
  it(`keeps the newest ${HISTORY_LIMIT}`, () => {
    let stack: HistoryEntry[] = [];
    for (let count = 1; count <= HISTORY_LIMIT + 5; count++)
      stack = pushHistory(stack, { model, label: `Change ${count}` });
    expect(stack).toHaveLength(HISTORY_LIMIT);
    expect(stack[0].label).toBe('Change 6');
    expect(stack.at(-1)!.label).toBe(`Change ${HISTORY_LIMIT + 5}`);
  });

  it('tells two plans apart by their builds and slot counts only', () => {
    expect(planKey(model)).toBe(planKey({ ...model }));
    expect(planKey(model)).not.toBe(planKey(removeSite(model, last.site_id)));
    expect(planKey(model)).not.toBe(
      planKey(setSlotCount(model, '396321843994895897', 'orbital', 3)),
    );
  });
});

describe('the keys', () => {
  const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

  it('undoes on Ctrl+Z or ⌘Z, and redoes on Ctrl+Shift+Z, Ctrl+Y or ⌘⇧Z', () => {
    expect(historyShortcut(press({ key: 'z', ctrlKey: true }))).toBe('undo');
    expect(historyShortcut(press({ key: 'z', metaKey: true }))).toBe('undo');
    expect(
      historyShortcut(press({ key: 'Z', ctrlKey: true, shiftKey: true })),
    ).toBe('redo');
    expect(
      historyShortcut(press({ key: 'Z', metaKey: true, shiftKey: true })),
    ).toBe('redo');
    expect(historyShortcut(press({ key: 'y', ctrlKey: true }))).toBe('redo');
  });

  it('leaves every other key alone', () => {
    expect(historyShortcut(press({ key: 'z' }))).toBeNull();
    expect(
      historyShortcut(press({ key: 'z', altKey: true, ctrlKey: true })),
    ).toBeNull();
    expect(historyShortcut(press({ key: 'y', metaKey: true }))).toBeNull();
    expect(historyShortcut(press({ key: 'x', ctrlKey: true }))).toBeNull();
  });

  it('counts a text box, a list to choose from and editable text as typing', () => {
    const typed = [
      Object.assign(document.createElement('input'), { type: 'text' }),
      Object.assign(document.createElement('input'), { type: 'search' }),
      Object.assign(document.createElement('input'), { type: 'number' }),
      document.createElement('textarea'),
      document.createElement('select'),
    ];
    for (const element of typed) expect(isTextField(element)).toBe(true);
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const inside = editable.appendChild(document.createElement('span'));
    expect(isTextField(inside)).toBe(true);
    editable.setAttribute('contenteditable', 'false');
    expect(isTextField(inside)).toBe(false);
    for (const element of [
      document.createElement('button'),
      Object.assign(document.createElement('input'), { type: 'checkbox' }),
      document.body,
      null,
    ])
      expect(isTextField(element)).toBe(false);
  });
});
