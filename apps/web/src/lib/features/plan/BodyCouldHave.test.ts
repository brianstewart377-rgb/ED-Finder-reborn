// "What could this body have?" on a body's card. The answers are Plan's own
// for a real 50-site plan, recorded (each fixture's own "source" says how).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import type { PlanBodyChoicesV1, PlanCatalogueV1 } from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { GLOSSARY } from '$lib/words/glossary';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import bodyFile from './__fixtures__/plan-body-real.json';
import goodsFile from './__fixtures__/plan-goods-real.json';
import real from './__fixtures__/plan-propose-real.json';
import BodyCardTestHost from './BodyCardTestHost.svelte';
import type { CouldHave } from './body-could-have';
import { goodsTable, readWords } from './goods';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';

vi.mock('./preview', () => ({
  evaluatePlanPreview: vi.fn(() => new Promise(() => {})),
}));

const bodies = real.bodies as PlanBodiesV1;
const answers = bodyFile.answers as unknown as Record<
  string,
  { body_ref: string; answer: PlanBodyChoicesV1 }
>;
const ASK = 'What could this body have?';

function show(
  short: keyof typeof bodyFile.answers,
  over: Partial<CouldHave> = {},
) {
  const { body_ref, answer } = answers[short];
  const could: CouldHave = {
    planKey: 'plan 1',
    started: true,
    signedIn: true,
    ask: vi.fn(async () => answer),
    add: vi.fn(() => true),
    table: goodsTable({
      ...recorded,
      ...goodsFile.catalogue,
    } as unknown as PlanCatalogueV1),
    ...over,
  };
  const props = {
    model: {
      system_id64: bodies.system_id64,
      sites: structuredClone(real.sites) as PlannerSite[],
      slots: structuredClone(real.slots),
    } as PlannerModel,
    location: resolvePlanLocations(bodies).find(
      (place) => place.body_ref === body_ref,
    )!,
    facilities: recorded.facilities as PlanFacilityV1[],
    bodies,
    systemName: real.system_name,
    could,
  };
  return { ...render(BodyCardTestHost, props), could, props, body_ref };
}
const press = () => fireEvent.click(screen.getByRole('button', { name: ASK }));
const shown = async () =>
  within(await screen.findByRole('list', { name: 'What this body could have' }))
    .getAllByRole('listitem')
    .filter((item) => item.dataset.bodyChoice);

afterEach(cleanup);

it('asks only when pressed, and shows the three that sell the most', async () => {
  const { could, body_ref } = show('11 c');
  expect(could.ask).not.toHaveBeenCalled();
  await press();
  expect(could.ask).toHaveBeenCalledExactlyOnceWith(
    body_ref,
    expect.any(AbortSignal),
  );
  const [first, second, third, ...none] = await shown();
  expect(none).toEqual([]);
  expect(first).toHaveTextContent('Best for High Tech');
  expect(first).toHaveTextContent(
    '3 builds, costs 1 T2, earns 2 T3, about 31,395 t',
  );
  expect(within(first).getByText('Sells 22 goods')).toBeInTheDocument();
  expect(second).toHaveTextContent('second to Military');
  expect(third).toHaveTextContent('Best for Refinery');
  // The four others fold, and none of this is a wall of text.
  expect(screen.getByText('4 more')).toBeInTheDocument();
});

it('says how sure it is, and that the rest of the plan stays', async () => {
  const { could } = show('11 c');
  await press();
  await shown();
  await fireEvent.click(
    screen.getByRole('button', { name: 'How sure is this?' }),
  );
  expect(screen.getByRole('tooltip')).toHaveTextContent(
    `${GLOSSARY['two-strongest'].says} The rest of your plan stays as it is. ${readWords(could.table!.read)}`,
  );
});

it('names the goods in words, and which ports would lose some', async () => {
  show('11 c');
  await press();
  const [first] = await shown();
  const goods = first.querySelector('.goods')!.textContent!;
  expect(goods.split(', ')).toHaveLength(22);
  expect(goods).toContain('Robotics');
  const industrial = document.querySelector('[data-body-choice="Industrial"]')!;
  expect(industrial).toHaveTextContent('9 ports no longer sure of some goods');
  expect(industrial.querySelectorAll('[data-body-lost] li')).toHaveLength(9);
  expect(industrial.querySelector('[data-body-lost] li')).toHaveTextContent(
    /\(step 2\):\s*[A-Z]/,
  );
});

it('for a port that stands, says only what is new', async () => {
  show('3');
  await press();
  const [first] = await shown();
  expect(first).toHaveTextContent('Sells 11 more goods');
  expect(
    document.querySelector('[data-body-choice="Tourism"]'),
  ).toHaveTextContent('Sells nothing new');
});

it('puts a choice in the plan with one press, and asks again for the plan it left', async () => {
  const { could, props, rerender } = show('11 c');
  await press();
  const [, second] = await shown();
  await fireEvent.click(
    within(second).getByRole('button', { name: /^Add to plan: / }),
  );
  expect(could.add).toHaveBeenCalledExactlyOnceWith(
    answers['11 c'].answer.choices[1],
    '2 builds added at 11 c',
  );
  // The plan is another one now: the choices were not for it.
  await rerender({ ...props, could: { ...could, planKey: 'plan 2' } });
  expect(screen.queryByRole('list', { name: ASK })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('list', { name: 'What this body could have' }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText('2 builds added at 11 c. Undo takes them out again.'),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: ASK })).toBeEnabled();
  // Undo: that is no longer so.
  await rerender({ ...props, could: { ...could, planKey: 'plan 1' } });
  expect(screen.queryByText(/Undo takes them out/)).not.toBeInTheDocument();
});

it('says in a few words why there is nothing', async () => {
  show('4');
  await press();
  expect(await screen.findByText('No free slot here.')).toBeInTheDocument();
  cleanup();
  // Nobody has entered this one's slots.
  show('3', { ask: vi.fn(async () => answers['barycentre 10'].answer) });
  await press();
  expect(
    await screen.findByText('Enter how many slots it has first.'),
  ).toBeInTheDocument();
  cleanup();
  const busy = 'Another layout is being worked out. Try again in a moment.';
  show('3', {
    ask: vi.fn(() =>
      Promise.reject(new ApiError(503, '/api/v1/plan/body', { detail: busy })),
    ),
  });
  await press();
  expect(await screen.findByText(busy)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: ASK })).toBeEnabled();
});

it('is offered only to a signed-in member whose plan has its first port', () => {
  show('3', { signedIn: false });
  expect(screen.getByText(/^Sign in, and Plan can say/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: ASK })).not.toBeInTheDocument();
  cleanup();
  show('3', { started: false });
  expect(
    screen.getByText(/^Choose the system's first port/),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: ASK })).not.toBeInTheDocument();
});

it('has nothing axe objects to, and no long dash', async () => {
  const { container } = show('11 c');
  await press();
  await shown();
  await waitFor(() => expect(screen.getByText('4 more')).toBeInTheDocument());
  const part = container.querySelector('[data-body-could-have]')!;
  expect(part.textContent).not.toMatch(/[–—]/);
  const { violations } = await axe.run(part as HTMLElement);
  expect(violations).toEqual([]);
});
