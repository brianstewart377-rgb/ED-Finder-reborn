<script lang="ts">
  // The camera button of the Summary and the site card, and the words that
  // say what the figures are compared with. It is one button, "Take a
  // snapshot" then "Clear snapshot", so the keyboard's place is not lost.
  import { Camera } from '@lucide/svelte';
  import { PLAN_WORDS } from './presentation';
  import { snapshotTime, type PlanView, type Snapshot } from './snapshots';

  let {
    snapshot,
    view,
    ready,
    byView = 'all',
    ontake,
    onclear,
  }: {
    snapshot: Snapshot | null;
    view: PlanView;
    /** The figures on show are the plan's own: there is a check, and it is
     * not from before the last change. */
    ready: boolean;
    /** Which figures differ between Built so far and Whole plan built, and so
     * are only compared in the view the snapshot was taken in. */
    byView?: 'all' | 'economies' | 'none';
    ontake: () => void;
    onclear: () => void;
  } = $props();
  const words = (which: PlanView) =>
    which === 'now' ? PLAN_WORDS.now : PLAN_WORDS.afterThePlan;
  const otherView = $derived(
    !!snapshot && byView !== 'none' && snapshot.view !== view,
  );
  const time = $derived(snapshot ? snapshotTime(snapshot.taken_at) : '');
</script>

<div class="snapshot-bar" data-plan-snapshot={snapshot ? 'taken' : 'none'}>
  <button
    type="button"
    disabled={!snapshot && !ready}
    title={snapshot
      ? 'Stop comparing'
      : ready
        ? 'Keep these figures as they are, to see what your next changes do to them'
        : 'Ready once Plan has checked the plan'}
    onclick={() => (snapshot ? onclear() : ontake())}
    ><Camera size={14} aria-hidden="true" />{snapshot
      ? 'Clear snapshot'
      : 'Take a snapshot'}</button
  >
  <p aria-live="polite" class:empty={!snapshot}>
    {#if snapshot && !(otherView && byView === 'all')}
      Compared with a snapshot taken at {time}.
    {/if}
    {#if snapshot && otherView}
      {byView === 'all'
        ? `The snapshot taken at ${time} is`
        : 'Its economies and links are'} of “{words(snapshot.view)}”, so {byView ===
      'all'
        ? 'nothing is'
        : 'they are not'} compared here. Choose “{words(snapshot.view)}” to
      compare.
    {/if}
  </p>
</div>

<style>
  .snapshot-bar {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.6rem;
    margin-bottom: 0.35rem;
    font-size: 0.8rem;
  }
  .snapshot-bar button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    width: auto;
    min-height: 1.75rem;
    padding: 0.15rem 0.55rem;
    font-size: 0.8rem;
  }
  .snapshot-bar p {
    flex: 1 1 10rem;
    margin: 0;
    color: var(--text-muted);
    line-height: 1.3;
  }
  .snapshot-bar p.empty {
    flex: 0 0 0;
  }
</style>
