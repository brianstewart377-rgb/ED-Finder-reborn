<script lang="ts">
  // The key in the header that opens "Go to". Where there is little room only
  // its magnifier is there, and the words are still said.
  import { Search } from '@lucide/svelte';
  import { goTo } from './go-to.svelte';
</script>

<button
  type="button"
  class="quiet-button go-to-key"
  aria-haspopup="dialog"
  aria-keyshortcuts="/ Control+K Meta+K"
  onclick={() => void goTo.show()}
  data-testid="go-to"
>
  <Search size={18} aria-hidden="true" />
  <span class="go-to-word">Go to</span><kbd aria-hidden="true">/</kbd>
</button>
