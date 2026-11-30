<script lang="ts">
import * as api from "../api";
import { run } from "../haptics";
import type { Route } from "../types";
import ActionBar from "../ui/ActionBar.svelte";
import Alert from "../ui/Alert.svelte";
import Card from "../ui/Card.svelte";
import Field from "../ui/Field.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Sheet from "../ui/Sheet.svelte";

let {
    onclose,
    oncreated
}: { onclose: () => void; oncreated: (route: Route) => void } = $props();

let source = $state("");
let dest = $state("");
let adding = $state(false);
let error = $state("");

const ready = $derived(
    source.trim() !== "" && dest.trim() !== "" && source.trim() !== dest.trim()
);

/** Both chats are looked up here, once, rather than on every keystroke. */
async function add() {
    if (!ready || adding) return;
    adding = true;
    error = "";
    try {
        // One outcome for the whole flow: two lookups then the create.
        const route = await run(async () => {
            const [from, to] = await Promise.all([
                api.resolveChat(source.trim(), "source"),
                api.resolveChat(dest.trim(), "destination")
            ]);
            return api.createRoute(from.chatId, to.chatId);
        });
        oncreated(route);
    } catch (e: any) {
        error = e.message;
    } finally {
        adding = false;
    }
}
</script>

{#snippet submit()}
    <ActionBar
        label="Add forwarding"
        busyLabel="Adding…"
        busy={adding}
        disabled={!ready}
        onclick={add}
    />
{/snippet}

<Sheet title="Add forwarding" onback={onclose} backLabel="Cancel" footer={submit}>
    <Hero title="Enter chats yourself">
        {#snippet glyph()}<Icon name="plus" size={46} stroke={1.6} />{/snippet}
        {#snippet lede()}
            For chats the picker does not list. I must already be in both.
        {/snippet}
    </Hero>

    {#if error}
        <Alert>{error}</Alert>
    {/if}

    <Card>
        <Field bind:value={source} placeholder="Source" />
        <Field bind:value={dest} placeholder="Destination" />
    </Card>
    <Note>
        A chat id, an @username or a t.me link. Both are checked when you tap
        Add. In a channel I have to be an admin.
    </Note>
</Sheet>
