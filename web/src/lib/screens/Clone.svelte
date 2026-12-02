<script lang="ts">
import { cubicOut } from "svelte/easing";
import { prefersReducedMotion } from "svelte/motion";
import { slide } from "svelte/transition";
import { tokenIssue } from "$schema";
import * as api from "../api";
import Steps from "../components/Steps.svelte";
import { run } from "../haptics";
import { botId, close, openTelegramLink } from "../telegram";
import Alert from "../ui/Alert.svelte";
import Avatar from "../ui/Avatar.svelte";
import Button from "../ui/Button.svelte";
import Card from "../ui/Card.svelte";
import Field from "../ui/Field.svelte";
import Heading from "../ui/Heading.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Screen from "../ui/Screen.svelte";

// One field covers both paths: a token that is already running here hands that
// bot back to whoever holds the token, so reclaiming needs no separate flow.
let {
    onback,
    onclaimed,
    backLabel = "Back"
}: {
    onback: () => void;
    onclaimed: () => void;
    backLabel?: string;
} = $props();

// Pasting a token always works, so only what depends on the probe waits.
let options = $state<{ newBotLink?: string } | null>(null);
const newBotLink = $derived(options?.newBotLink);
api.cloneOptions()
    .then((o) => {
        options = o;
    })
    .catch(() => {
        // The token path always works, so a failed probe is not an error.
        options = {};
    });

let token = $state("");
let checking = $state(false);
let claiming = $state(false);
let error = $state("");
let found = $state<api.BotInfo | null>(null);
let claimed = $state<{ bot: api.BotInfo; alreadyRunning: boolean } | null>(
    null
);

const ms = (full: number) => (prefersReducedMotion.current ? 0 : full);

const issue = $derived(tokenIssue(token));
const ready = $derived(token.trim() !== "" && issue === null);

async function check() {
    if (!ready) return;
    checking = true;
    error = "";
    try {
        found = await api.checkClone(token.trim());
    } catch (e: any) {
        error = e.message;
    } finally {
        checking = false;
    }
}

async function confirm() {
    claiming = true;
    error = "";
    try {
        const result = await run(() => api.clone(token.trim()));
        token = "";
        found = null;
        // The initData is signed for this bot only, so only this bot's settings
        // can open here; any other has to be opened from its own chat.
        if (result.bot.id === botId()) {
            onclaimed();
            return;
        }
        claimed = result;
    } catch (e: any) {
        error = e.message;
    } finally {
        claiming = false;
    }
}

const steps = [
    {
        title: "Open BotFather",
        body: "Send /newbot, then pick a name and a username."
    },
    {
        title: "Copy the token",
        body: "It replies with a line like 123456789:AA-Hh…, which is the token."
    },
    {
        title: "Paste it above",
        body: "Your bot starts straight away, with its own chats and rules."
    }
];
</script>

{#snippet botRow(bot: api.BotInfo, detail: string)}
    <Card>
        <Row label={bot.firstName} description={detail} strong>
            {#snippet leading()}
                {#if bot.photo}
                    <img class="photo" src={bot.photo} alt="" />
                {:else}
                    <Avatar
                        chatId={bot.id}
                        name={bot.firstName}
                        size="var(--ui-avatar)"
                    />
                {/if}
            {/snippet}
        </Row>
    </Card>
{/snippet}

<Screen onback={claimed ? undefined : onback} {backLabel} title="Your own bot" credit>
    <Hero title={claimed ? "All yours" : "Your own bot"}>
        {#snippet glyph()}
            {#if claimed?.bot.photo}
                <img class="photo hero" src={claimed.bot.photo} alt="" />
            {:else}
                <Icon name="key" size={46} stroke={1.6} />
            {/if}
        {/snippet}
        {#snippet lede()}
            {#if claimed}
                Your own bot is running.
            {:else}
                It runs the same forwarding here, with its own chats and rules.
                It takes about a minute.
            {/if}
        {/snippet}
    </Hero>

    {#if claimed}
        {@render botRow(claimed.bot, `@${claimed.bot.username}`)}
        <Note>
            {claimed.alreadyRunning
                ? "It was already running here, so its forwarding is untouched."
                : "Open it and send /settings to choose what it forwards."}
        </Note>
        <div class="stack">
            <Button
                label="Open @{claimed.bot.username}"
                onclick={() =>
                    openTelegramLink(`https://t.me/${claimed?.bot.username}`)}
            />
            <Button label="Back to the chat" tone="quiet" onclick={close} />
        </div>
    {:else if found}
        <Heading title="Confirm" />
        {@render botRow(found, `@${found.username} · ${found.id}`)}
        <Note>
            Confirm and this bot becomes yours, owned by your Telegram account.
        </Note>
        {#if error}<Alert>{error}</Alert>{/if}
        <div class="stack">
            <Button
                label={claiming ? "Setting it up…" : "Make it mine"}
                disabled={claiming}
                onclick={confirm}
            />
            <Button
                label="Use a different token"
                tone="quiet"
                onclick={() => {
                    found = null;
                    error = "";
                }}
            />
        </div>
    {:else}
        {#if newBotLink}
            <div
                class="reveal"
                transition:slide={{ duration: ms(260), easing: cubicOut }}
            >
                <Button
                    label="Create your own bot"
                    onclick={() => {
                        // Telegram takes over; left open, the app spins
                        // behind its panel.
                        openTelegramLink(newBotLink!);
                        close();
                    }}
                />
                <Note>
                    Telegram asks you for a name, creates the bot and hands it
                    to me. I message you here when it is ready.
                </Note>
            </div>
        {/if}

        <Heading title="Bot token" />
        <Card>
            <Field bind:value={token} placeholder="Paste the bot token" mono />
        </Card>
        {#if issue}<Note tone="danger">{issue}</Note>{/if}
        <Note>
            {newBotLink
                ? "For a bot you made yourself. It is checked with Telegram and never stored. If this bot already runs here, its token takes it back."
                : "Checked with Telegram and never stored. If you created this bot, its token takes it back."}
        </Note>
        {#if error}<Alert>{error}</Alert>{/if}
        <Button
            label={checking ? "Checking…" : "Continue"}
            tone={newBotLink ? "quiet" : "accent"}
            disabled={!ready || checking}
            onclick={check}
        />

        {#if options && !newBotLink}
            <Heading title="No bot yet?" />
            <Steps {steps} />
            <Button
                label="Open BotFather"
                tone="quiet"
                onclick={() => openTelegramLink("https://t.me/BotFather")}
            />
        {/if}
    {/if}
</Screen>

<style>
.photo {
    width: var(--ui-avatar);
    height: var(--ui-avatar);
    border-radius: 50%;
    object-fit: cover;
}
.photo.hero {
    width: var(--ui-media);
    height: var(--ui-media);
}
.stack {
    display: flex;
    flex-direction: column;
    gap: var(--ui-gap);
}
/* Edge to edge itself, since slide clips it; its children take the gutter. */
.reveal {
    display: flex;
    flex-direction: column;
    margin-inline: 0;
}
.reveal > :global(*) {
    margin-inline: var(--ui-gutter);
}
</style>
