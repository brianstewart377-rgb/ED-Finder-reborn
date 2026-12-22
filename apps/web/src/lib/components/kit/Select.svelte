<script lang="ts" generics="T extends string">
  // One of a list, with its name above it.
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import Field from './Field.svelte';

  let {
    label,
    hint,
    options,
    value = $bindable(),
    ...rest
  }: {
    label: string;
    hint?: string;
    options: ReadonlyArray<{ value: T; text: string }>;
    value: T;
  } & Omit<HTMLSelectAttributes, 'value'> = $props();
</script>

<Field {label} {hint}>
  <select {...rest} bind:value>
    {#each options as option (option.value)}
      <option value={option.value}>{option.text}</option>
    {/each}
  </select>
</Field>
