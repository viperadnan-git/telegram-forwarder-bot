<script lang="ts">
import Card from "../ui/Card.svelte";
import Row from "../ui/Row.svelte";

// Numbered because the order matters: each step needs the one before it.
let { steps }: { steps: { title: string; body: string }[] } = $props();
</script>

<Card>
    {#each steps as step, i (step.title)}
        <Row label={step.title} description={step.body}>
            {#snippet leading()}<span class="n">{i + 1}</span>{/snippet}
        </Row>
    {/each}
</Card>

<style>
.n {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--ui-accent) 16%, transparent);
    color: var(--ui-accent);
    font-size: var(--ui-note);
    font-weight: var(--ui-weight-button);
    font-variant-numeric: tabular-nums;
}
</style>
