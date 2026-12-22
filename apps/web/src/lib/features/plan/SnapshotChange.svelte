<script lang="ts">
  // How a figure has changed since a snapshot, beside the figure: "(+3)".
  // The sign says which way; the colour only repeats whether that is for the
  // better, and a screen reader is told in words. Nothing when there is
  // nothing to compare.
  import { changeInWords, signedChange } from './snapshots';

  let {
    change,
    better = 'more',
    unit = '',
  }: {
    change: number | null;
    /** Which way is good: fewer is, for what needs attention or hauling. */
    better?: 'more' | 'fewer';
    /** Written after the figure: " t". */
    unit?: string;
  } = $props();
  const tone = $derived(
    !change ? 'same' : change > 0 === (better === 'more') ? 'good' : 'bad',
  );
</script>

{#if change !== null}<span
    class="snapshot-change"
    data-snapshot-change={tone}
    title={changeInWords(change, unit)}
    ><span aria-hidden="true">({signedChange(change)}{change ? unit : ''})</span
    ><span class="plan-sr-only">, {changeInWords(change, unit)}</span></span
  >{/if}

<style>
  .snapshot-change {
    position: relative;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .snapshot-change[data-snapshot-change='good'] {
    color: var(--ok);
  }
  .snapshot-change[data-snapshot-change='bad'] {
    color: var(--danger);
  }
</style>
