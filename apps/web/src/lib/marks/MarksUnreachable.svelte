<script lang="ts">
  // One line where a page's marks could not be sent to the account, or read
  // from it. Nothing is lost by it.
  import type { AccountMarks } from './account-marks';

  let {
    marks,
    what,
  }: {
    marks: AccountMarks;
    /** What the page calls them: "Done and Skip". */
    what: string;
  } = $props();
</script>

{#if $marks.unreachable}
  <p role="status" class="unreachable" data-testid="marks-unreachable">
    Your account cannot be reached. {what} are kept in this browser until it can.
  </p>
{/if}

<style>
  .unreachable {
    margin: 0 0 0.6rem;
    padding-inline: 0.35rem;
    color: var(--text);
    font-size: 0.88rem;
    line-height: 1.5;
  }
</style>
