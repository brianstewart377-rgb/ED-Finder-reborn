<script lang="ts">
  // The front page: for a visitor what the site does, for a member what is
  // going on now (HomeNow).
  import { asset, resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { findHome } from '$lib/features/explore/find-link';
  import HomeFind from '$lib/features/home/HomeFind.svelte';
  import HomeNow from '$lib/features/home/HomeNow.svelte';
  import { rememberedPlansOf } from '$lib/persistence/stores';

  // Until the site has said who is there, a browser a member used last opens
  // on their page, so that it does not first show a visitor's.
  const memberLast = rememberedPlansOf() !== null;
  const member = $derived(
    $auth.loading ? memberLast || $auth.authenticated : $auth.authenticated,
  );

  const steps = [
    {
      href: findHome(),
      label: 'Find your system',
      detail: 'Choose an economy, or two together, and refine your search.',
    },
    {
      href: '/system',
      label: 'Understand its potential',
      detail: 'See its bodies, its stations and which economies suit it.',
    },
    {
      href: '/build',
      label: 'Plan your colony',
      detail: 'Choose sites, order builds and review your plan.',
    },
  ] as const;
</script>

<svelte:head>
  <title>ED-Finder: find your next frontier</title>
  <meta
    name="description"
    content="Elite Dangerous: find a system to colonise, plan it, and see what to haul. Find the planets with the best paid life."
  />
</svelte:head>

<WorkspaceHeader />
<main class="home-page" class:for-member={member}>
  {#if member}
    <HomeNow />
  {:else}
    {#if $auth.error}<SiteAway line />{/if}
    <section class="kit-panel home-hero" aria-labelledby="home-heading">
      <picture class="hero-art cut-frame" aria-hidden="true">
        <source
          media="(max-width: 640px)"
          srcset={asset('/assets/home-hero-black-hole-960.webp')}
        />
        <img
          src={asset('/assets/home-hero-black-hole-1920.webp')}
          alt=""
          aria-hidden="true"
          width="1920"
          height="1080"
          fetchpriority="high"
        />
      </picture>
      <div class="hero-copy">
        <h1 id="home-heading">Find your next <br />frontier.</h1>
        <p class="lede">
          Find a system to colonise, plan it, and see what to haul. Find the
          planets with the best paid life.
        </p>
        <p class="hero-note">You can look around without signing in.</p>
      </div>
      <HomeFind />
    </section>

    <section class="home-steps" aria-label="Your colony journey">
      {#each steps as step (step.href)}
        <a class="kit-tile journey-step" href={resolve(step.href)}>
          <h2>{step.label}</h2>
          <p>{step.detail}</p>
        </a>
      {/each}
    </section>
  {/if}
</main>
<footer class="site-footer">
  <div class="footer-line">
    <span><strong>ED:FINDER</strong> · Your Elite Dangerous companion.</span>
    <span>Find. Build. Make it yours.</span>
  </div>
  <p class="frontier-credit">
    ED-Finder was created using assets and imagery from Elite Dangerous, with
    the permission of Frontier Developments plc, for non-commercial purposes. It
    is not endorsed by nor reflects the views or opinions of Frontier
    Developments and no employee of Frontier Developments was involved in the
    making of it.
  </p>
</footer>

<style>
  .home-page,
  .site-footer {
    width: min(1800px, calc(100% - 2rem));
    margin-inline: auto;
  }

  .home-page {
    display: grid;
    gap: 0.9rem;
    padding-top: 1.1rem;
  }

  /* The header of a member's page has room above it, as on every tab. */
  .home-page.for-member {
    gap: 0;
    padding-top: 0;
  }

  .home-hero {
    position: relative;
    isolation: isolate;
    display: grid;
    align-content: space-between;
    gap: 2rem;
    min-height: min(41rem, calc(100svh - 14.5rem));
  }

  .hero-art {
    position: absolute;
    z-index: -1;
    inset: 0;
    overflow: hidden;
    border-radius: var(--radius-screen);
    pointer-events: none;
  }

  .hero-art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 40%;
  }

  /* The dark the words stand on, and the screen's lit edge. */
  .hero-art::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--bg-void) 90%, transparent),
      color-mix(in srgb, var(--bg-void) 78%, transparent) 30%,
      transparent 68%
    );
    box-shadow: var(--shadow-screen);
  }

  .hero-copy {
    max-width: 46rem;
    padding: clamp(2rem, 7vh, 4.4rem) 3.2rem 0;
  }

  .home-hero h1 {
    margin: 0;
    font-size: clamp(2.8rem, 5vw, 4.75rem);
    line-height: 0.98;
  }

  .lede {
    max-width: 33rem;
    margin: 1rem 0 0;
    color: var(--text);
    font-size: 1.06rem;
    line-height: 1.5;
  }

  .hero-note {
    max-width: 33rem;
    margin: 0.75rem 0 0;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.5;
  }

  .home-hero > :global(.home-find-form) {
    margin: 0 clamp(0.6rem, 2vw, 1.75rem) clamp(0.6rem, 2vw, 1.6rem);
  }

  .home-steps {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.8rem;
  }

  .journey-step {
    padding: 1.1rem 1.25rem 1.2rem;
    text-decoration: none;
  }

  .journey-step h2 {
    margin: 0 0 0.35rem;
    font-size: 1.4rem;
    line-height: 1.15;
  }

  .journey-step p {
    margin: 0;
    color: var(--text-on-plate);
    font-size: 0.88rem;
    line-height: 1.5;
  }

  .site-footer {
    margin-top: 2rem;
    padding-block: 1.1rem 2rem;
    border-top: 1px solid var(--line);
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.7;
  }

  .footer-line {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .site-footer strong {
    color: var(--text);
  }

  .frontier-credit {
    max-width: 150ch;
    margin: 0.75rem 0 0;
  }

  @media (max-width: 56.25rem) {
    .home-steps {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (max-width: 40rem) {
    .home-page,
    .site-footer {
      width: calc(100% - 1rem);
    }

    .home-page {
      padding-top: 0.75rem;
    }

    .hero-copy {
      padding: 1.75rem 1.1rem 0;
    }

    .hero-art::after {
      background: linear-gradient(
        180deg,
        color-mix(in srgb, var(--bg-void) 82%, transparent),
        color-mix(in srgb, var(--bg-void) 74%, transparent) 60%,
        color-mix(in srgb, var(--bg-void) 40%, transparent)
      );
    }
  }
</style>
