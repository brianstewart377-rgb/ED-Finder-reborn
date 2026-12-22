<script lang="ts">
  // One of each part of the kit, for its tests.
  import Badge from './Badge.svelte';
  import BigNumber from './BigNumber.svelte';
  import Field from './Field.svelte';
  import Gauge from './Gauge.svelte';
  import Key from './Key.svelte';
  import PageHeader from './PageHeader.svelte';
  import Panel from './Panel.svelte';
  import Select from './Select.svelte';
  import StatBar from './StatBar.svelte';
  import Switch from './Switch.svelte';

  let {
    share = 0.24,
    points = 5,
    onpress = () => {},
  }: {
    share?: number;
    points?: number;
    onpress?: (what: string) => void;
  } = $props();
  let view = $state<'now' | 'after'>('now');
  let economy = $state('');
</script>

<main id="main-content">
  <PageHeader title="LP 634-1" system facts="5 bodies">
    {#snippet switches()}
      <Switch
        label="Show"
        options={[
          { value: 'now', text: 'Built so far' },
          { value: 'after', text: 'Whole plan built' },
        ]}
        value={view}
        onchange={(to) => {
          view = to;
          onpress(to);
        }}
      />
      <Switch
        label="Plan or Haul"
        options={[
          { value: 'plan', text: 'Plan', href: '/build/plan' },
          { value: 'haul', text: 'Haul', href: '/build/haul' },
        ]}
        value="haul"
      />
    {/snippet}
    {#snippet actions()}
      <Key onclick={() => onpress('quiet')}>Build order</Key>
      <Key kind="main" type="submit">Review</Key>
    {/snippet}
  </PageHeader>
  <Panel title="Summary">
    {#snippet actions()}<Key href="/find">Find</Key>{/snippet}
    <BigNumber
      label="Tier 2"
      value={points}
      format={(figure) => (figure > 0 ? `+${figure}` : `${figure}`)}
      towards={7}
      note="Next port 7"
    />
    <Gauge
      value={share}
      max={1}
      text={`${Math.round(share * 100)}%`}
      label="done"
    />
    <Gauge value={-6} max={3} text="−6" label="Security" kind="balance" />
    <Panel sunk aria-label="Compared">
      <StatBar label="Bodies" value={46} max={92} text="46" />
    </Panel>
    <Badge tone="bad">Blocked</Badge>
    <Key kind="danger" disabled onclick={() => onpress('danger')}>Abandon</Key>
  </Panel>
  <Field label="System name" hint="Two letters or more"><input /></Field>
  <Select
    label="Economy"
    bind:value={economy}
    options={[
      { value: '', text: 'Any economy' },
      { value: 'Refinery', text: 'Refinery' },
    ]}
  />
  <output>{economy}</output>
</main>
