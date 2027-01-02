<script lang="ts">
  import type { PlanStepV1 } from '$lib/api';
  import type { PlannerSite } from './model';

  let {
    kind,
  }: {
    kind:
      | PlannerSite['status']
      | PlanStepV1['result']
      | 'orbital'
      | 'surface'
      | 'landable'
      | 'rings'
      | 'volcanism'
      | 'geology'
      | 'life'
      | 'atmosphere'
      | 'terraforming';
  } = $props();
</script>

<svg
  class="plan-icon"
  viewBox="0 0 16 16"
  width="14"
  height="14"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if kind === 'orbital'}
    <circle cx="8" cy="8" r="5.5" stroke-dasharray="0.5 3" />
  {:else if kind === 'surface'}
    <circle cx="8" cy="8" r="5.5" />
    <ellipse cx="8" cy="8" rx="2.5" ry="5.5" />
    <path d="M2.5 8h11" />
  {:else if kind === 'complete' || kind === 'COUNTED'}
    <circle cx="8" cy="8" r="5.5" fill="currentColor" stroke="none" />
  {:else if kind === 'building'}
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 2.5a5.5 5.5 0 0 0 0 11Z" fill="currentColor" stroke="none" />
  {:else if kind === 'planned'}
    <circle cx="8" cy="8" r="5.5" />
  {:else if kind === 'demolished'}
    <!-- A struck-out circle: the ✗ is Blocked's. -->
    <circle cx="8" cy="8" r="5.5" />
    <path d="m4.1 11.9 7.8-7.8" />
  {:else if kind === 'BLOCKED'}
    <path d="m4 4 8 8M12 4l-8 8" />
  {:else if kind === 'OK'}
    <path d="m3 8 3 3 7-7" />
  {:else if kind === 'NEEDS_INFO'}
    <circle cx="8" cy="8" r="6" />
    <path d="M6.2 5.8a1.8 1.8 0 1 1 3.1 1.3C8.5 7.8 8 8 8 9" />
    <circle cx="8" cy="11.5" r="0.7" fill="currentColor" stroke="none" />
  {:else if kind === 'IGNORED'}
    <path d="M3 8h10" />
  {:else if kind === 'rings'}
    <circle cx="8" cy="8" r="3.6" fill="currentColor" stroke="none" />
    <path d="M1.5 10.5c3 1 9.5-1.5 13-5" />
  {:else if kind === 'landable'}
    <!-- Down onto the ground: a ship can land there. Not an "L", which is
         the large landing pad in the facility picker. -->
    <path d="M8 2.5v7M5 6.5l3 3 3-3M3 13h10" />
  {:else if kind === 'volcanism'}
    <!-- A volcano with its plume. -->
    <path d="M2 13.5 6 7.5h4l4 6ZM8 5V2M5.2 4.6 4 2.6M10.8 4.6 12 2.6" />
  {:else if kind === 'geology'}
    <!-- A rock. -->
    <path d="M2.5 12.5 4 7l4.5-3L13 7l.8 5.5ZM4 7l4 2 5-2M8 9l-.5 3.5" />
  {:else if kind === 'life'}
    <!-- A leaf. -->
    <path d="M3 13.5C2.5 6.5 6.5 3 13.5 2.5c.3 7-3.2 10.5-9 9.5M3 13.5 9 7" />
  {:else if kind === 'atmosphere'}
    <!-- A cloud. -->
    <path
      d="M4.7 12.5h6.7a2.7 2.7 0 0 0 .3-5.4 3.9 3.9 0 0 0-7.5.7 2.4 2.4 0 0 0 .5 4.7Z"
    />
  {:else if kind === 'terraforming'}
    <!-- A plant coming up. -->
    <path
      d="M8 14V8M8 8.5C8 6 6 4.5 2.8 4.5 2.8 7.3 5 8.5 8 8.5ZM8 7c0-2.5 1.8-4.2 5.2-4.2C13.2 5.8 11.2 7 8 7Z"
    />
  {/if}
</svg>

<style>
  .plan-icon {
    display: inline-block;
    flex: 0 0 0.875rem;
    width: 0.875rem;
    height: 0.875rem;
    vertical-align: -0.125rem;
  }
</style>
