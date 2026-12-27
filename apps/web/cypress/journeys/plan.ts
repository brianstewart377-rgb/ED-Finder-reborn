import {
  A_SMALL_PLAN,
  aMemberOpensThePlan,
  AN_HOUR_AFTER,
  LP_634_1,
  nothingScrollsSideways,
  PLANET_1,
  planInOrbit,
  type PlannedSite,
  toTheMiddle,
  unanswered,
} from './shared';

// ---------------------------------------------------------------------------
// What a member does on the Plan page.
//
// The system is the visitor's, LP 634-1, with the live site's own answers for
// it. The member's construction site is the first real site of the Haul
// journeys' answer (a real list, as the game wrote it), said to be in this
// system: only the system differs. In the two journeys about that site the
// planner's sums are not played back (the plan is made in the journey, and
// its steps get new ids each time), so the page says it could not work the
// plan out; that is not what those journeys are about.
//
// The last journey edits a plan, and is about the sums. Its plan is kept in
// the browser before the page opens, the id of the build it adds is the same
// on every run, and each question it puts to the planner's check is answered
// with the answer Plan's own route gave to that very question.
// ---------------------------------------------------------------------------

/** The real build as a site in this system. */
function inThisSystem(build: {
  market_id: number;
  read_at: string;
  site_name: string;
  site_type: string;
  progress: number;
  needs: { left_t: number };
}): PlannedSite {
  return {
    market_id: build.market_id,
    read_at: build.read_at,
    system_id64: LP_634_1,
    system_name: 'LP 634-1',
    site_name: build.site_name,
    site_type: build.site_type,
    progress: build.progress,
    state: 'building',
    left_t: build.needs.left_t,
  };
}
const PLANET_2 = '108092522223375066';

/** The id the page gives the build added in the journey. */
const ADDED = '00000000-0000-4000-8000-000000000001';

/** Recorded answers of Plan's check, each with the very request it answers. */
interface RecordedChecks {
  source: string;
  answers: { what: string; request: unknown; answer: unknown }[];
}

/**
 * The planner's check answers only the requests it was recorded on: the
 * page's checks of the plan after each change, the body card's question and
 * the facility picker's previews (fixtures/journeys/lp-634-1/plan-edit-*.json,
 * each with its source). Any other request is one no journey answers.
 */
function theChecksOfThisPlan(): void {
  cy.fixture('journeys/lp-634-1/plan-edit-checks.json').then(
    (checks: RecordedChecks) =>
      cy
        .fixture('journeys/lp-634-1/plan-edit-previews.json')
        .then((previews: RecordedChecks) => {
          const recorded = [...checks.answers, ...previews.answers];
          cy.intercept('POST', '/api/v1/plan/evaluate', (request) => {
            const found = recorded.find((item) =>
              Cypress._.isEqual(item.request, request.body),
            );
            if (found) {
              request.reply({ body: found.answer });
              return;
            }
            const sites = (
              request.body as { sites: { site_id: string; status: string }[] }
            ).sites.map((site) => `${site.site_id} ${site.status}`);
            unanswered.push(
              `POST /api/v1/plan/evaluate for ${sites.join(', ')}`,
            );
            request.reply({
              statusCode: 501,
              body: { detail: 'no journey answers this' },
            });
          });
        }),
  );
}

/** Before the page loads: the member's plan is in this browser, and the ids
 * the page makes up for new builds are the same on every run, so that its
 * requests are the recorded ones. */
function withTheSmallPlan(): void {
  cy.on('window:before:load', (page) => {
    page.localStorage.setItem(
      'ed_colony_projects_v1',
      JSON.stringify(A_SMALL_PLAN),
    );
    let made = 0;
    page.crypto.randomUUID = () => {
      made += 1;
      return `00000000-0000-4000-8000-${String(made).padStart(12, '0')}` as const;
    };
  });
}

/** The words of an element, with its spacing made single. */
function wordsOf($element: JQuery): string {
  return ($element.text() ?? '').replace(/\s+/gu, ' ').trim();
}

/** The Summary, once the check has answered the plan as it is now. */
function theSummary(): Cypress.Chainable<JQuery> {
  return cy
    .get('[data-plan-summary]')
    .should('have.attr', 'aria-busy', 'false')
    .and(
      'not.contain.text',
      'Showing the results from before your last change.',
    );
}

/** The Summary's points as they are read out: the figure on the screen counts
 * up to them. */
function thePointsAre(tier2: string, tier3: string): void {
  cy.get('[data-summary-tier=2] .said').should('have.text', tier2);
  cy.get('[data-summary-tier=3] .said').should('have.text', tier3);
}

/** A body's builds are in a box under its line: its name, its slots and its +. */
function theBoxIsUnder(ref: string): void {
  cy.get(`[data-plan-body="${ref}"]`).should(([row]) => {
    const line = [...row.querySelectorAll('.body-name, .add-build')].map(
      (part) => part.getBoundingClientRect(),
    );
    const box = row.querySelector('[data-site-box]')!.getBoundingClientRect();
    for (const part of line)
      expect(part.bottom, 'over the box').to.be.at.most(box.top + 1);
  });
}

/** Where the Bodies / Table switch is on the page (not the window). */
function whereTheSwitchIs(): Cypress.Chainable<{ left: number; top: number }> {
  return cy.get('[data-system-view-switch]').then(([group]) => {
    const at = group.getBoundingClientRect();
    const page = group.ownerDocument.defaultView!;
    return { left: at.left + page.scrollX, top: at.top + page.scrollY };
  });
}

describe('What a member does on the Plan page', () => {
  beforeEach(() => {
    unanswered.length = 0;
  });
  afterEach(() => {
    cy.then(() =>
      expect(
        unanswered,
        'questions the page asked that this journey has no answer for',
      ).to.deep.equal([]),
    );
  });

  it('goes from the plan to Haul and back, on the same system both ways', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [newest, older] = answer.builds;
      aMemberOpensThePlan(() => []);
      // The older of the two builds is put in this system: Haul would open on
      // the other one's if it were not told.
      cy.intercept('GET', /^\/api\/v1\/haul(\?counted=[0-9,]*)?$/u, {
        ...answer,
        builds: [
          newest,
          { ...older, system_id64: LP_634_1, system_name: 'LP 634-1' },
        ],
      });
      cy.intercept('GET', '/api/v1/plugin/keys', { body: [] });
      cy.intercept('GET', '/api/v1/haul/carrier-link', {
        fixture: 'journeys/haul/carrier-link.json',
      });
      const choice = (name: string) =>
        cy.contains('nav[aria-label="Plan or Haul"] a', name);

      choice('Haul').click();
      cy.location('pathname').should('eq', '/build/haul');
      cy.get('[data-testid=haul-system-select]').should('have.value', LP_634_1);
      choice('Haul').should('have.attr', 'aria-current', 'page');
      choice('Plan').click();
      cy.contains('h1', 'LP 634-1');
      cy.location('pathname').should('eq', '/build/plan');
      cy.location('search').should('eq', `?system=${LP_634_1}`);

      // Another system, chosen in Haul, is the one Plan would open. Choosing
      // it is not a step in the history: back is the plan just left.
      choice('Haul').click();
      cy.get('[data-testid=haul-system-select]').select(newest.system_id64);
      cy.location('search').should('eq', `?system=${newest.system_id64}`);
      choice('Plan').should(
        'have.attr',
        'href',
        `/build/plan?system=${newest.system_id64}`,
      );
      cy.go('back');
      cy.contains('h1', 'LP 634-1');
    });
  });

  it('plans a port, places it in the game, and says on its card which site it is with "Docked? Build it"', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      aMemberOpensThePlan(() => [inThisSystem(build)]);
      // Plan the port: an outpost in orbit of the first body.
      planInOrbit('orbital_outpost_civilian');

      // In the box under the bar it asks whether the new site is that port:
      // its goods are.
      cy.get('[data-testid=plan-news]').should(
        'contain.text',
        'From the game:',
      );
      cy.get('[data-testid=new-site]')
        .should('contain.text', `New site: ${build.site_name}.`)
        .and('contain.text', 'Is it step 1, Civilian outpost in orbit at ');
      // The page says, once, that a site here is not in the plan yet.
      cy.get('#plan-tool-order').click();
      cy.get('[data-testid=plan-docked-notice]')
        .should('be.visible')
        .and('contain.text', build.site_name);
      cy.get('.build-step').should('have.length', 1);
      cy.get('.build-step .step-state').should('contain.text', 'Planned');
      // The row has only its handle and its name to press: the button is on
      // the build's card, which its name opens.
      cy.get('.build-step').contains('Docked? Build it').should('not.exist');
      cy.injectAxe();
      cy.checkA11y();
      cy.get('.build-step [data-step-open]').click();
      cy.get('[data-plan-site-card]').within(() => {
        // At the top of the card, in view without scrolling.
        cy.contains('button', 'Docked? Build it').should('be.visible').click();
        // It asks on the card, with the site chosen and in hand.
        cy.get('[data-testid=plan-docked-box]')
          .should('be.visible')
          .and('contain.text', build.site_name);
        cy.get(`[data-testid=plan-docked-site-${build.market_id}]`)
          .should('be.checked')
          .and('have.focus');
      });
      cy.checkA11y();
      cy.get('[data-testid=plan-docked-yes]').click();

      // The build is that site now: being built, with the game's name and
      // how far along it is. The button, the notice and the question have gone.
      cy.get('[data-testid=new-site]').should('not.exist');
      cy.get('[data-testid=plan-docked-box]').should('not.exist');
      cy.get('[data-plan-site-card]').within(() => {
        cy.get('h2').should('contain.text', build.site_name);
        // To the middle: the card's head stays at the top, over what scrolls.
        cy.get('[data-testid=plan-card-real-site]')
          .then(toTheMiddle)
          .should('be.visible')
          .and('contain.text', '24% done');
      });
      cy.get('.build-step .step-state').should('contain.text', 'Being built');
      cy.get('.build-step h3').should('have.text', build.site_name);
      cy.get('.build-step [data-testid^=plan-real-site-]')
        .should('be.visible')
        .and('contain.text', 'In game: 24%');
      cy.get('[data-testid^=plan-docked-]').should('not.exist');
      // It is kept in this browser.
      cy.window().then((page) => {
        const joined = JSON.parse(
          page.localStorage.getItem('edfinder.plan.joined-sites') ?? '{}',
        ) as Record<string, string>;
        expect(Object.keys(joined)).to.deep.equal([String(build.market_id)]);
      });
    });
  });

  it('sets a linked step to demolished, and takes its site off Haul from there', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      const [build] = answer.builds;
      // Once it is taken off, Haul has no site of the member's here.
      let off = false;
      aMemberOpensThePlan(() => (off ? [] : [inThisSystem(build)]));
      cy.intercept(
        'DELETE',
        `/api/v1/haul/builds/${build.market_id}`,
        (request) => {
          off = true;
          request.reply({
            market_id: build.market_id,
            removed_at: new Date(AN_HOUR_AFTER).toISOString(),
          });
        },
      ).as('off');
      // The first port cannot be demolished, so the site is a second build:
      // another outpost, placed and linked.
      planInOrbit('orbital_outpost_civilian');
      planInOrbit('orbital_outpost_civilian');
      cy.get('#plan-tool-order').click();
      cy.get('.build-step').should('have.length', 2);
      // Its card, which its name in Build order opens, says which site it is.
      cy.get('.build-step').eq(1).find('[data-step-open]').click();
      cy.contains('[data-plan-site-card] button', 'Docked? Build it').click();
      cy.get('[data-testid=plan-docked-yes]').click();
      cy.get('.build-step')
        .eq(1)
        .find('[data-testid^=plan-real-site-]')
        .should('be.visible');

      // The site was demolished in the game: the member says so on the
      // same card, which is still open.
      cy.get('[data-plan-site-card]')
        .should('be.visible')
        .within(() => {
          cy.contains('label', 'Status').find('select').select('demolished');
        });
      // The plan is changed at once, and the card asks about Haul under
      // Status, with nothing taken off yet.
      cy.get('.build-step')
        .eq(1)
        .find('.step-state')
        .should('contain.text', 'Demolished');
      cy.get('[data-plan-site-card] [data-testid=plan-off-haul]')
        .should('be.visible')
        .and('contain.text', `Take ${build.site_name} off Haul too?`);
      cy.get('[data-testid=plan-docked-notice]').should('not.exist');
      cy.get('[data-testid=plan-off-haul-yes]').should('have.focus').click();
      cy.wait('@off');
      cy.get('[data-testid=plan-off-haul]').should(
        'contain.text',
        `${build.site_name} is off your Haul list.`,
      );
      // The page asked Haul again: it has no site here to say is unplanned.
      cy.get('[data-testid=plan-off-haul-ok]').click();
      cy.get('[data-testid=plan-off-haul]').should('not.exist');
      cy.get('[data-testid=plan-docked-notice]').should('not.exist');
      cy.window().then((page) => {
        expect(
          JSON.parse(
            page.localStorage.getItem('edfinder.plan.joined-sites') ?? '{}',
          ),
        ).to.deep.equal({});
      });
    });
  });

  it('starts a plan from what stands in the colony, says what the game does not, and takes it all out with one Undo, on a phone too', () => {
    cy.fixture('journeys/haul/haul.json').then((answer) => {
      cy.fixture('journeys/haul/standing.json').then(({ builds }) => {
        const [build] = answer.builds;
        const named = (name: string) =>
          builds.find((one: { name: string }) => one.name === name);
        // A real Coriolis and a real plan's refinery and security station, as
        // the site answers for them: only where they are differs.
        const standing = [
          { ...named('Test Port 1'), distance_ls: 910.2 },
          { ...named('Test Site 6'), body: 'LP 634-1 1 a' },
          { ...named('Test Site 13'), distance_ls: 1319.6 },
          {
            ...named('Test Site 9'),
            distance_ls: 2445.1,
            likely: ['LP 634-1 3'],
          },
        ];
        aMemberOpensThePlan(() => [inThisSystem(build)], undefined, standing);
        cy.get('[data-testid=plan-standing]')
          .should('be.visible')
          .and('contain.text', 'Your colony already stands here')
          .and('contain.text', '3 finished builds and 1 being built.');
        cy.injectAxe();
        cy.checkA11y();
        cy.get('[data-testid=plan-standing-open]').click();
        cy.get('[data-testid=plan-panel-standing]')
          .should('be.visible')
          .within(() => {
            // The game has said everything about the refinery, and only one
            // body ever is as far away as the finished security station.
            cy.contains('summary', '2 are known').click();
            cy.contains('li', 'Test Site 9')
              .should('contain.text', 'Likely')
              .find('select')
              .find('option:selected')
              .should('contain.text', '3, 2,446 ls');
            cy.contains('h3', '2 need a word from you');
            // How far it is from the star says which bodies are likely.
            cy.get('[aria-label="Test Port 1"]').within(() => {
              cy.contains('Finished, in orbit, 910 ls from the star.');
              cy.get('optgroup')
                .first()
                .should('have.attr', 'label', 'About as far from the star')
                .and('contain.text', '1, 911 ls');
              cy.get('[data-standing-tick]').check();
            });
            // Both are ticked, and their body is said once.
            cy.get('[aria-label="Test Site 13"] [data-standing-tick]').check();
            cy.contains('2 ticked: they are on');
            cy.get('[data-testid=plan-standing-together]').select(PLANET_1);
            cy.contains('2 are on body 1 now.');
            cy.get('[aria-label="Test Site 13"]')
              .contains('Leave it out for now')
              .click();
            cy.get('[data-testid=plan-standing-put]').should(
              'contain.text',
              'Put 3 builds in the plan',
            );
          });
        cy.checkA11y();
        // Nothing is in the plan before it is pressed.
        cy.get('[data-plan-tile]').should('not.exist');
        cy.get('[data-testid=plan-standing-put]').click();
        cy.get('[data-testid=plan-panel-standing]').should('not.be.visible');
        cy.get('[data-testid=plan-standing-done]').should(
          'contain.text',
          '3 builds from the game are in the plan.',
        );
        cy.get('[data-plan-tile]').should('have.length', 3);
        cy.get(`[data-plan-body="${PLANET_1}"] [data-plan-tile]`).should(
          'contain.text',
          'Test Port 1',
        );
        // One Undo, and the offer is there again: on a phone.
        cy.viewport(390, 844);
        cy.contains('button', 'Undo').click();
        cy.get('[data-plan-tile]').should('not.exist');
        cy.get('[data-testid=plan-standing-open]').click();
        cy.get('[data-testid=plan-standing-put]').should('be.visible');
        nothingScrollsSideways();
        cy.checkA11y();
      });
    });
  });

  it('adds a build from the picker, changes it on its card, undoes and redoes that, and reads the build order, on a phone too', () => {
    withTheSmallPlan();
    // Haul has no construction site of the member's in this system.
    aMemberOpensThePlan(() => [], theChecksOfThisPlan);
    cy.get('[data-plan-tile]').should('have.length', 2);
    // From the keyboard, the planner starts with links past the header to
    // the bodies and to the Summary, shown only while they have focus.
    cy.contains('.plan-skip-links a', 'Skip to Summary')
      .should(($link) =>
        expect($link[0].getBoundingClientRect().width).to.be.at.most(1),
      )
      .focus()
      .should(($link) =>
        expect($link[0].getBoundingClientRect().width).to.be.greaterThan(100),
      )
      .click();
    cy.focused().should('have.id', 'plan-summary-title');
    // The points on one line, as the title row shows them.
    theSummary().within(() => {
      thePointsAre('+1', '+1');
      cy.get('[data-plan-stat=wealth] strong').should('have.text', '+7');
      cy.get('[data-plan-stat=security] strong').should('have.text', '\u22122');
    });

    // The + beside planet 2 opens the facilities that fit there, each with
    // what it gives, its pad and its stats from the catalogue, and what it
    // would cost this plan from Plan's check.
    cy.get(`[data-plan-body="${PLANET_2}"] .add-build`).click();
    cy.get('.facility-picker-dialog')
      .should('be.visible')
      .within(() => {
        cy.contains('h3', 'Add a facility on body 2');
        cy.get('[data-preview-id=coriolis_station]').within(() => {
          cy.get('.picker-pad').should(
            'have.attr',
            'title',
            'Largest landing pad: Large',
          );
          cy.get('.picker-economy').should(
            'contain.text',
            "Takes the body's economies",
          );
        });
        cy.get('[data-preview-id=orbital_installation_space_bar]')
          .scrollIntoView()
          .within(() => {
            cy.get('.picker-economy').should('contain.text', 'Tourism');
            cy.get('.picker-stats').should(
              'have.attr',
              'title',
              'Security \u22122 · Wealth +3 · Standard of living +3',
            );
            cy.get('.picker-cost').should('contain.text', '-1 T2 · +1 T3');
            cy.contains('button', 'Space bar').click();
          });
        cy.contains('h4', 'Preview: Space bar').should('have.focus');
        cy.get('[data-add-to-plan]').click();
      });
    cy.get('.facility-picker-dialog').should('not.exist');

    // It is on planet 2 in System layout, with its economy's square, and the
    // Summary's points and stats are the plan's with it.
    cy.get(`[data-plan-body="${PLANET_2}"] [data-plan-tile="${ADDED}"]`)
      .should('contain.text', 'Space bar')
      .find('.economy-square')
      .should('have.attr', 'data-economy', 'Tourism')
      .and('have.attr', 'title', 'Tourism economy');
    theBoxIsUnder(PLANET_2);
    theSummary().within(() => {
      thePointsAre('0', '+2');
      cy.get('[data-plan-stat=wealth] strong').should('have.text', '+10');
      cy.get('[data-plan-stat=security] strong').should('have.text', '\u22124');
    });

    // Its card: pressing the tile opens it beside the layout.
    cy.get(`[data-plan-tile="${ADDED}"]`).click();
    // The card is longer than its column, which scrolls: its head is in view.
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('h2')
        .should('be.visible')
        .and('have.focus')
        .and('contain.text', 'Space bar');
      cy.contains('Step 3');
      // What it adds: its stats, and what it unlocks.
      cy.get('[data-plan-site-adds]').within(() => {
        cy.contains('h3', 'What it adds');
        cy.get('[data-plan-site-stat]').then(($rows) => {
          expect(
            $rows.toArray().map((row) => wordsOf(Cypress.$(row))),
          ).to.deep.equal([
            '\u22122 Security',
            '+3 Wealth',
            '+3 Standard of living',
          ]);
        });
        cy.contains('Unlocks');
      });
      // The member has started building it in the game.
      cy.contains('label', 'Status').find('select').select('Being built');
    });
    // Scrolled to the card's foot, its head (Close and its name) is still in
    // view under the strip: it stays at the top of the column.
    cy.get('.plan-aside').then(([aside]) => {
      aside.scrollTop = aside.scrollHeight;
    });
    cy.get(`[data-plan-site-card="${ADDED}"]`).should(([card]) => {
      const aside = card.closest<HTMLElement>('.plan-aside')!;
      const column = aside.getBoundingClientRect();
      const strip = aside
        .querySelector('[data-plan-summary-strip]')!
        .getBoundingClientRect();
      const close = card
        .querySelector('[aria-label="Close site card"]')!
        .getBoundingClientRect();
      const name = card.querySelector('h2')!.getBoundingClientRect();
      expect(aside.scrollTop, 'the column has scrolled').to.be.greaterThan(0);
      expect(close.top, 'Close under the strip').to.be.at.least(
        strip.bottom - 1,
      );
      expect(name.top, 'the name under the strip').to.be.at.least(
        strip.bottom - 1,
      );
      expect(name.bottom, 'the name in the column').to.be.at.most(
        column.bottom,
      );
    });
    // At this width the card takes the column beside the layout, under a
    // strip with the plan's points; the strip opens the whole Summary as a
    // side panel, where the build is listed as being built.
    cy.get('.plan-aside [data-plan-summary-strip]')
      .should('be.visible')
      .within(() => {
        cy.get('[data-plan-strip-balance=2]').should(($chip) =>
          expect(wordsOf($chip)).to.equal('T2 0'),
        );
        cy.get('[data-plan-strip-balance=3]').should(($chip) =>
          expect(wordsOf($chip)).to.equal('T3 +2'),
        );
      })
      .click();
    cy.get('[data-testid=plan-panel-summary]')
      .should('be.visible')
      .find('[data-plan-summary]')
      .should('be.visible');
    theSummary().within(() => {
      cy.contains('h3', 'Building now');
      cy.contains('button', 'Space bar').should('be.visible');
    });
    cy.get('[data-testid=plan-panel-summary-close]').click();
    cy.get('[data-testid=plan-panel-summary]').should('not.be.visible');
    cy.get(`[data-plan-site-card="${ADDED}"] h2`).should('be.visible');
    // And names it.
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('.site-card-name').click();
      cy.get('.site-card-name-edit input')
        .should('have.focus')
        .type('Night Lounge{enter}');
      cy.get('h2').should('contain.text', 'Night Lounge');
      cy.get('.site-card-name').should('have.focus');
    });
    cy.get(`[data-plan-tile="${ADDED}"] .site-name`).should(
      'have.text',
      'Night Lounge',
    );
    theSummary();

    // The page with the card open is one everyone can use.
    cy.injectAxe();
    cy.checkA11y();

    // Undo, in the header, takes the name back off; Redo puts it back. The
    // status stays as it was set.
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Undo')
        .should('have.attr', 'title', 'Undo: Space bar renamed to Night Lounge')
        .click();
    });
    cy.get(`[data-plan-site-card="${ADDED}"]`).within(() => {
      cy.get('h2').should('contain.text', 'Space bar');
      cy.get('.site-card-name').should('contain.text', 'No name yet');
      cy.contains('label', 'Status')
        .find('select')
        .should('have.value', 'building');
    });
    cy.get(`[data-plan-tile="${ADDED}"] .site-name`).should(
      'have.text',
      'Space bar',
    );
    cy.get('.plan-header-actions').within(() => {
      cy.contains('button', 'Redo')
        .should('have.attr', 'title', 'Redo: Space bar renamed to Night Lounge')
        .click();
    });
    cy.get(`[data-plan-site-card="${ADDED}"] h2`).should(
      'contain.text',
      'Night Lounge',
    );
    theSummary();

    // System layout as a table, a row for each build, and back to the bodies.
    // The switch stays where it was pressed, in both views. (Pressed with the
    // page at its top, where the controls are not yet held under the command
    // bar, and without Cypress scrolling the page first.)
    cy.scrollTo(0, 0);
    whereTheSwitchIs().then((before) => {
      cy.get('[role=group][aria-label="Show the system as"]')
        .contains('button', 'Table')
        .click({ scrollBehavior: false })
        .should('have.attr', 'aria-pressed', 'true');
      whereTheSwitchIs().should('deep.equal', before);
    });
    cy.get('[data-plan-body]').should('not.exist');
    cy.get('[data-plan-sites-table] [data-plan-row]').should('have.length', 3);
    cy.get(`[data-plan-row="${ADDED}"]`).within(() => {
      cy.get(`[data-plan-tile="${ADDED}"]`).should('have.text', 'Night Lounge');
      cy.get('.economy-square').should('have.attr', 'data-economy', 'Tourism');
      cy.get('select[aria-label="Status for step 3"]').should(
        'have.value',
        'building',
      );
    });
    cy.scrollTo(0, 0);
    whereTheSwitchIs().then((before) => {
      cy.get('[role=group][aria-label="Show the system as"]')
        .contains('button', 'Bodies')
        .click({ scrollBehavior: false })
        .should('have.attr', 'aria-pressed', 'true');
      whereTheSwitchIs().should('deep.equal', before);
    });
    cy.get('[data-plan-sites-table]').should('not.exist');
    cy.get('[data-plan-body]').should('have.length', 5);
    cy.get(`[data-plan-body="${PLANET_2}"] [data-plan-tile="${ADDED}"]`).should(
      'be.visible',
    );

    // A body's name opens its card in place of the site's, with what a port
    // there would start with, from Plan's check.
    cy.get(`[data-plan-body="${PLANET_1}"] .body-name`).click();
    cy.get('[data-plan-site-card]').should('not.exist');
    cy.get(`[data-plan-body-card="${PLANET_1}"]`)
      .should('be.visible')
      .within(() => {
        cy.get('h2')
          .should('have.focus')
          .and('have.attr', 'title', 'LP 634-1 1');
        cy.contains('h3', 'Builds here (2)');
        cy.get('[data-plan-port-start]').within(() => {
          cy.contains('h3', 'What a port here would start with');
          cy.contains(
            'If a Coriolis were built here, it would start with these economies:',
          );
          cy.get('[data-economy-name]').then(($economies) => {
            expect(
              $economies.toArray().map((item) => item.dataset.economyName),
            ).to.deep.equal(['Industrial']);
          });
        });
      });

    // Build order: a row for each build, with what it costs and earns of
    // each tier and the points after it, under the columns' names. It is a
    // side panel, with the open card beside it, and the address says so.
    cy.get('#plan-tool-order').should('contain.text', '(3)').click();
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.location('search').should('contain', 'tab=build-order');
    cy.get(`[data-plan-body-card="${PLANET_1}"]`).should('be.visible');
    cy.get('.build-order-head .step-points > span').should(($names) =>
      expect($names.toArray().map((name) => name.textContent)).to.deep.equal([
        'T2',
        'T3',
        'T2 after',
        'T3 after',
      ]),
    );
    cy.get('.build-step').should('have.length', 3);
    cy.get('.build-step .step-budget').should(($rows) => {
      const cells = $rows
        .toArray()
        .map((row) =>
          [...row.querySelectorAll('.step-cell > [aria-hidden=true]')].map(
            (cell) => cell.textContent?.trim(),
          ),
        );
      // The two finished builds, in full; the one being built, what it
      // costs, and the Tier 3 point it earns when finished, which the total
      // with the whole plan built counts already: each column adds up to the total.
      expect(cells).to.deep.equal([
        ['0', '+1', '0', '1'],
        ['+1', '0', '1', '1'],
        ['\u22121', '+1', '0', '1'],
      ]);
    });
    cy.get('.build-step')
      .eq(2)
      .within(() => {
        cy.get('[data-tier="3"] .later').should('have.text', '+1');
        cy.get('[data-step-later]').should('have.text', '+1 T3 when finished');
      });
    cy.get('[data-testid=build-order-total]').should(($total) =>
      expect(wordsOf($total)).to.equal(
        'Total with the whole plan built: T2 0 · T3 2',
      ),
    );

    // On a phone: the body's card is a side panel over the page, the strip
    // that opens the Summary is in the command bar at the top (under a panel
    // while one is open), and nothing runs off the side of the screen, in
    // Build order or in System layout. Build order was open with the card, so
    // it is back once the card closes.
    cy.viewport(390, 844);
    cy.get('[data-plan-command-bar] [data-plan-summary-strip]').should('exist');
    cy.get('[data-testid=plan-panel-body]')
      .should('be.visible')
      .find(`[data-plan-body-card="${PLANET_1}"]`)
      .should('be.visible');
    nothingScrollsSideways();
    cy.get('[data-testid=plan-panel-body-close]').click();
    cy.get('[data-testid=plan-panel-body]').should('not.be.visible');
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.get('.build-step').should('have.length', 3).first().should('be.visible');
    // Each row is two lines at most: the build, then its figures.
    cy.get('.build-step').each(($row) => {
      const name = $row[0].querySelector('[data-step-open]')!;
      const figures = $row[0].querySelector('.step-points')!;
      expect(
        figures.getBoundingClientRect().top,
        'figures under the name',
      ).to.be.at.least(name.getBoundingClientRect().bottom - 1);
      expect($row[0].getBoundingClientRect().height, 'row height').to.be.below(
        60,
      );
    });
    nothingScrollsSideways();
    // A step's name opens its card in the panel's place; closing the card
    // brings the order back, with the hand on the same step.
    cy.get('.build-step').eq(2).find('[data-step-open]').click();
    cy.get('[data-testid=plan-panel-site]').should('be.visible');
    cy.get('[data-testid=plan-panel-order]').should('not.be.visible');
    cy.get('[data-testid=plan-panel-site-close]').click();
    cy.get('[data-testid=plan-panel-order]').should('be.visible');
    cy.focused().should('have.text', 'Night Lounge');
    // Escape shuts it: System layout is the page, and the hand is back on
    // the button.
    cy.focused().type('{esc}');
    cy.get('[data-testid=plan-panel-order]').should('not.be.visible');
    cy.focused().should('have.id', 'plan-tool-order');
    cy.location('search').should('not.contain', 'tab=');
    cy.get('[data-plan-command-bar] [data-plan-summary-strip]').should(
      'be.visible',
    );
    // The command bar is one row that stays at the top of the window while
    // the page scrolls (this small plan is too short to scroll far), and the
    // first body is on the first screen.
    cy.scrollTo(0, 0);
    cy.get('[data-plan-command-bar]').should(([bar]) => {
      expect(bar.getBoundingClientRect().height, 'bar height').to.be.lessThan(
        64,
      );
      const placed = getComputedStyle(bar);
      expect(placed.position).to.equal('sticky');
      expect(placed.top).to.equal('0px');
    });
    cy.get('[data-plan-body]')
      .first()
      .should(([body]) => {
        expect(body.getBoundingClientRect().top, 'first body').to.be.lessThan(
          844 - 40,
        );
      });
    theBoxIsUnder(PLANET_2);
    // System layout's controls are one line, and all that View holds is on the
    // screen, over the bodies.
    cy.get('.system-heading').should(([line]) =>
      expect(line.offsetHeight, 'one line').to.be.lessThan(60),
    );
    cy.get('[data-plan-view-key]').click();
    for (const name of ['Show names', 'Charts:', 'Filter bodies'])
      cy.get('[data-plan-view-menu]')
        .contains(name)
        .should('be.visible')
        .and(([control]) => {
          const at = control.getBoundingClientRect();
          expect(at.width, `${name}: width`).to.be.greaterThan(0);
          expect(at.left, `${name}: left edge`).to.be.at.least(0);
          expect(at.right, `${name}: right edge`).to.be.at.most(
            control.ownerDocument.documentElement.clientWidth,
          );
        });
    cy.checkA11y();
    // A press on the words is one on their box, and the menu stays open for it.
    cy.contains('[data-plan-view-menu] label', 'Show names').click('right');
    cy.get('[data-plan-view-key]').should('contain.text', 'No names');
    cy.contains('[data-plan-view-menu] label', 'Show names').click('right');
    cy.get('[data-plan-view-key]').should('not.contain.text', 'No names');
    cy.get('[data-plan-view-menu]').click('bottomRight');
    // With all of it said on the key, the page still does not slide sideways.
    cy.get('[data-plan-view-menu] select').select('All ports');
    cy.contains('[data-plan-view-menu] button', 'Filter bodies').click();
    cy.focused().parent().should('contain.text', 'Hide empty bodies');
    cy.focused().check();
    cy.get('[data-plan-view-key]')
      .should('contain.text', '1 filter')
      .and('contain.text', 'Charts: All ports');
    cy.get('.system-heading').should(([lines]) =>
      expect(lines.offsetHeight, 'two lines').to.be.lessThan(100),
    );
    nothingScrollsSideways();
    // The controls stay just under the command bar while the bodies scroll
    // (this small plan is too short to scroll far), never under it.
    cy.scrollTo('bottom');
    cy.get('[data-system-controls]').should(([controls]) => {
      const bar = controls.ownerDocument.querySelector<HTMLElement>(
        '[data-plan-command-bar]',
      )!;
      const placed = getComputedStyle(controls);
      expect(placed.position).to.equal('sticky');
      expect(placed.top).to.equal(`${bar.offsetHeight}px`);
      expect(
        controls.getBoundingClientRect().top,
        'top of the controls',
      ).to.be.at.least(bar.getBoundingClientRect().bottom - 1);
    });
    cy.contains('label', 'Hide empty bodies').find('input').uncheck();
    cy.contains('.body-filter button', 'Close').click();
    cy.get('.body-filter').should('not.exist');
    cy.focused().should('have.attr', 'data-plan-view-key');
    cy.get(`[data-plan-tile="${ADDED}"]`).should('be.visible').click();
    cy.get('[data-testid=plan-panel-site]')
      .should('be.visible')
      .find(`[data-plan-site-card="${ADDED}"]`)
      .should('be.visible');
    cy.focused()
      .should('have.id', 'plan-panel-site-title')
      .and('have.text', 'Night Lounge');
    nothingScrollsSideways();
    cy.checkA11y();
  });
});
