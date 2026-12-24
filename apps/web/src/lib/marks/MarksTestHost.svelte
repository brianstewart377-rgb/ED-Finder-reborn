<script lang="ts">
  // A page that shows marks, for the test of how often it looks.
  import { lookWhileOpen, type AccountMarks } from './account-marks';

  let { marks }: { marks: AccountMarks } = $props();
  // svelte-ignore state_referenced_locally
  lookWhileOpen(marks);
</script>
