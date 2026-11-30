<script lang="ts">
import { impact } from "../haptics";
import { close, copyText, myId } from "../telegram";
import Button from "../ui/Button.svelte";
import Card from "../ui/Card.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Screen from "../ui/Screen.svelte";

let {
    reason,
    onhelp,
    onclone
}: {
    reason: "unclaimed" | "not-owner";
    onhelp: () => void;
    onclone: () => void;
} = $props();

let copied = $state(false);

const mine = myId();

async function copyMine() {
    if (mine === undefined || !(await copyText(String(mine)))) return;
    copied = true;
    impact();
    setTimeout(() => (copied = false), 1600);
}
</script>

<Screen credit>
    <Hero title={reason === "unclaimed" ? "No owner yet" : "Not your bot"}>
        {#snippet glyph()}<Icon name="mark" size={46} />{/snippet}
        {#snippet lede()}
            {#if reason === "unclaimed"}
                Nobody has claimed this bot, so there is nothing to configure
                yet.
            {:else}
                Only its owner can change what this bot forwards. Set up your
                own instead — it takes about a minute.
            {/if}
        {/snippet}
    </Hero>

    {#if reason === "unclaimed"}
        <Card>
            <Row
                label="Send /set_owner"
                description="In the chat with this bot, to claim it"
            >
                {#snippet leading()}<Icon name="owner" size={22} />{/snippet}
            </Row>
        </Card>
        <Button label="Back to the chat" onclick={close} />
    {:else}
        <Card>
            <Row label="Create your own bot" chevron onclick={onclone}>
                {#snippet leading()}<Icon name="key" size={22} />{/snippet}
            </Row>
            <Row label="How it works" chevron onclick={onhelp}>
                {#snippet leading()}<Icon name="help" size={22} />{/snippet}
            </Row>
            {#if mine !== undefined}
                <Row
                    label="Your id"
                    description={copied
                        ? "Copied"
                        : "Send it to the owner to be handed this bot"}
                    value={String(mine)}
                    onclick={copyMine}
                >
                    {#snippet leading()}<Icon name="copy" size={22} />{/snippet}
                </Row>
            {/if}
        </Card>
        <Note>The owner can hand the bot to you with /set_owner and your id.</Note>
        <Button label="Back to the chat" tone="quiet" onclick={close} />
    {/if}
</Screen>
