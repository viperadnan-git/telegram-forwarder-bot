<script lang="ts">
import { cubicOut } from "svelte/easing";
import { prefersReducedMotion } from "svelte/motion";
import { slide } from "svelte/transition";
import * as api from "../api";
import { impact, run } from "../haptics";
import { close, copyText, myId } from "../telegram";
import Button from "../ui/Button.svelte";
import Card from "../ui/Card.svelte";
import { ask } from "../ui/confirm.svelte";
import Field from "../ui/Field.svelte";
import Heading from "../ui/Heading.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Screen from "../ui/Screen.svelte";

let { onback, backLabel = "Back" }: { onback: () => void; backLabel?: string } =
    $props();

let input = $state("");
let busy = $state(false);
let error = $state("");
let handedTo = $state<number | null>(null);
let copied = $state(false);

const mine = myId();

// Only for bots Telegram created: the manager holds their tokens.
let managed = $state(false);
let managedBusy = $state(false);
// Its own, so a failure here never renders as a rejected user id below.
let managedError = $state("");

// A JS transition is outside the stylesheet's reduced-motion rule.
const ms = (full: number) => (prefersReducedMotion.current ? 0 : full);
api.managedState()
    .then((state) => {
        managed = state.managed;
    })
    .catch(() => {
        // Not managed, or the manager is not running: the section stays hidden.
    });

async function patchManaged(patch: { rotate?: boolean; remove?: boolean }) {
    if (managedBusy) return;
    managedBusy = true;
    managedError = "";
    try {
        await run(() => api.updateManaged(patch));
    } catch (e: any) {
        managedError = e.message;
    } finally {
        managedBusy = false;
    }
}

/** No Bot API method deletes a bot; @BotFather is the only place. */
async function removeBot() {
    if (
        !(await ask(
            "Delete this bot's setup?",
            [
                "Everything it forwards, and every rule you have set, is deleted here for good.",
                "The bot stays on Telegram and stops until you set it up again. Delete it in @BotFather to remove it entirely."
            ],
            "Delete"
        ))
    ) {
        return;
    }
    await patchManaged({ remove: true });
    if (!managedError) close();
}

async function replaceToken() {
    if (
        !(await ask(
            "Replace this bot's token?",
            "The current one stops working immediately, along with anything else using it. Forwarding here carries on with the new token.",
            "Replace"
        ))
    ) {
        return;
    }
    await patchManaged({ rotate: true });
}

async function copyMine() {
    if (mine === undefined || !(await copyText(String(mine)))) return;
    copied = true;
    impact();
    setTimeout(() => (copied = false), 1600);
}

async function handOver() {
    const target = input.trim();
    if (!target) return;
    if (
        !(await ask(
            `Hand this bot to ${target}?`,
            "You lose access immediately. Only they can hand it back.",
            "Hand over"
        ))
    ) {
        return;
    }

    busy = true;
    error = "";
    try {
        handedTo = await run(() => api.handOver(target));
    } catch (e: any) {
        error = e.message;
    } finally {
        busy = false;
    }
}
</script>

<Screen onback={handedTo ? undefined : onback} {backLabel} title="Owner" credit>
    <Hero title="Owner">
        {#snippet glyph()}<Icon name="owner" size={46} stroke={1.6} />{/snippet}
        {#snippet lede()}
            {handedTo
                ? "This bot has a new owner."
                : "Only the owner can open these settings or change what the bot forwards."}
        {/snippet}
    </Hero>

    {#if handedTo}
        <Card>
            <Row label="New owner" value={String(handedTo)}>
                {#snippet leading()}<Icon name="owner" size={22} />{/snippet}
            </Row>
        </Card>
        <Note>
            Your forwarding rules stay as they are: they belong to the bot, not
            to you. Ask the new owner if you need it back.
        </Note>
        <Button label="Back to the chat" onclick={close} />
    {:else}
        {#if mine !== undefined}
            <Card>
                <Row
                    label="Your id"
                    description={copied ? "Copied" : "Tap to copy"}
                    value={String(mine)}
                    onclick={copyMine}
                >
                    {#snippet leading()}<Icon name="copy" size={22} />{/snippet}
                </Row>
            </Card>
        {/if}

        {#if managed}
            <div
                class="reveal"
                transition:slide={{ duration: ms(260), easing: cubicOut }}
            >
                <Heading title="This bot" />
                <Card>
                    <Row
                        label={managedBusy ? "Working…" : "Replace token"}
                        disabled={managedBusy}
                        onclick={replaceToken}
                    >
                        {#snippet leading()}<Icon name="key" size={22} />{/snippet}
                    </Row>
                    <Row
                        label="Delete setup"
                        tone="danger"
                        disabled={managedBusy}
                        onclick={removeBot}
                    >
                        {#snippet leading()}<Icon name="trash" size={22} />{/snippet}
                    </Row>
                </Card>
                {#if managedError}<Note tone="danger">{managedError}</Note>{/if}
                <Note>
                    Telegram created this bot for me, so I can replace its token
                    without @BotFather. Deleting removes its setup from here;
                    only @BotFather can delete the bot itself.
                </Note>
            </div>
        {/if}

        <Heading title="Hand it over" />
        <Card>
            <Field
                bind:value={input}
                placeholder="New owner's user id"
                mono={/^-?\d+$/.test(input.trim())}
            />
        </Card>
        {#if error}<Note tone="danger">{error}</Note>{/if}
        <Note>
            Bots can only find people by numeric id, so a @username will not
            work. Ask them to open this bot's settings: the page shows their id.
        </Note>

        <Button
            label={busy ? "Handing over…" : "Hand over"}
            tone="danger"
            disabled={!input.trim() || busy}
            onclick={handOver}
        />
        <Note>
            You lose access the moment this goes through, and only the new owner
            can hand it back.
        </Note>
    {/if}
</Screen>

<style>
/* The wrapper stands between Screen's body and these, so it repeats the
   body's gutter and rhythm for them. Edge to edge itself: slide clips it. */
.reveal {
    margin-inline: 0;
}
.reveal > :global(*) {
    margin-inline: var(--ui-gutter);
}
.reveal > :global(.ui-heading) {
    margin-bottom: 0;
}
.reveal > :global(.ui-heading + *) {
    margin-top: 10px;
}
.reveal > :global(.ui-note) {
    margin-top: 8px;
}
</style>
