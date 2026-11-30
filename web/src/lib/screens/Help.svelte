<script lang="ts">
import * as api from "../api";
import Steps from "../components/Steps.svelte";
import SyntaxList from "../components/SyntaxList.svelte";
import { impact } from "../haptics";
import { botId, copyText } from "../telegram";
import Card from "../ui/Card.svelte";
import Heading from "../ui/Heading.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Screen from "../ui/Screen.svelte";

let { onback, backLabel = "Back" }: { onback: () => void; backLabel?: string } =
    $props();

let copied = $state(false);

// Main Mini Apps are configured per bot in BotFather, and the id has to be in
// the URL: launching from the profile carries no start parameter.
const appUrl = botId() ? `${location.origin}/app/settings?bot=${botId()}` : "";

async function copyUrl() {
    if (!(await copyText(appUrl))) return;
    copied = true;
    impact();
    setTimeout(() => (copied = false), 1600);
}

const steps = [
    {
        title: "Add me to both chats",
        body: "In a channel, as an admin. In a group, make me an admin or turn off Group Privacy in BotFather, or I cannot read the messages."
    },
    {
        title: "Send /set",
        body: "Pick the source, then the destination, from Telegram's chat list."
    },
    {
        title: "Open Settings",
        body: "Give each destination its own filters, mode and caption rules."
    }
];

const openButtonSteps = [
    { title: "Open BotFather", body: "Send /mybots, then pick your bot." },
    {
        title: "Configure Mini App",
        body: "Under Bot Settings, tap Enable Mini App."
    },
    {
        title: "Send it the URL below",
        body: "The button appears on your bot's profile and beside it in your chat list."
    }
];

// Mirrors what src/chatref.ts accepts.
const chatFormats: [string, string][] = [
    ["-1001234567890", "Chat id"],
    ["@mychannel", "Username"],
    ["t.me/mychannel", "Link to a public chat"],
    ["t.me/mychannel/42", "Link to a message — the chat is taken from it"],
    ["t.me/c/1234567890/42", "Message link in a private chat"]
];

const commands: [string, string][] = [
    ["/settings", "Open this app"],
    ["/set", "Pick the two chats from a list"],
    ["/set (source) (destination)", "Add one without the picker"],
    ["/rem (source) (destination)", "Remove one destination"],
    ["/rem (source)", "Remove every destination for a source"],
    ["/get", "List everything"],
    ["/get (source)", "List one source's destinations"],
    ["/set_owner (user id)", "Hand the bot to someone else"],
    ["/cancel", "Stop a half-finished /set"]
];

const tokenSteps = [
    {
        title: "Create a bot",
        body: "Open @BotFather and send /newbot. Pick a name and a username."
    },
    {
        title: "Forward me the token",
        body: "BotFather replies with a message holding the token. Forward that whole message here."
    },
    {
        title: "It is yours",
        body: "Your own routes and settings. Nothing is shared with this bot."
    }
];

const managedSteps = [
    {
        title: "Tap Create your own bot",
        body: "In Settings, or under /start. Telegram asks for a name and makes the bot."
    },
    {
        title: "It is yours",
        body: "It starts here straight away, with your own routes and settings."
    }
];

// Set only where this bot can have Telegram create the new one outright.
let newBotLink = $state<string | undefined>(undefined);
api.cloneOptions()
    .then((o) => {
        newBotLink = o.newBotLink;
    })
    .catch(() => {
        // The token route always works, so it is the fallback.
    });

const faq = [
    {
        q: "Nothing is being forwarded",
        a: "I only see messages in chats I belong to. In a channel I must be an admin; in a group, turn off Group Privacy in BotFather or make me an admin. Check the destination is not paused or stopped."
    },
    {
        q: "My channel is not in the picker",
        a: "The picker only lists channels where we are both admins, and groups I am in. Add me first, then send /set again, or enter the chat yourself."
    },
    {
        q: "My pattern was rejected",
        a: "Patterns run on RE2, which cannot backtrack, so a bad pattern cannot hang the bot. Lookbehind ((?<=…)) and backreferences (\\1) are not supported. For a named group use (?P<name>…)."
    },
    {
        q: "Forward mode will not let me change the caption",
        a: "Forward sends the original untouched, so it cannot rewrite captions or drop buttons. Switch that destination to Copy."
    },
    {
        q: "How do I block a file type?",
        a: "Add a rule under Never forward, choose Pattern, match against the file name, and use a pattern like \\.(exe|apk)$."
    }
];
</script>

<Screen {onback} {backLabel} title="Help" credit>
    <Hero title="Help">
        {#snippet glyph()}<Icon name="help" size={46} stroke={1.6} />{/snippet}
        {#snippet lede()}
            Forward messages between your chats, one source to many
            destinations.
        {/snippet}
    </Hero>

    <Heading title="Getting started" />
    <Steps {steps} />

    <Heading title="Naming a chat" />
    <SyntaxList items={chatFormats} />
    <Note>
        Invite links (t.me/+…) carry no chat id, so they cannot be used. I still
        have to be in both chats.
    </Note>

    <Heading title="Commands" />
    <SyntaxList items={commands} />
    <Note>
        Only the owner can use /set, /get, /rem and /settings. Anyone can set up
        their own bot.
    </Note>

    <Heading title="Your own bot" />
    <Steps steps={newBotLink ? managedSteps : tokenSteps} />
    <Note>
        Free, and it takes about a minute.
        {#if !newBotLink}<a href="https://t.me/BotFather">Open BotFather</a>{/if}
    </Note>

    <Heading title="Add an Open button" />
    <Steps steps={openButtonSteps} />
    <Card>
        {#if appUrl}
            <Row
                label={copied ? "Copied" : "Copy the URL"}
                description={appUrl}
                onclick={copyUrl}
            >
                {#snippet leading()}<Icon name="copy" size={22} />{/snippet}
            </Row>
        {:else}
            <Row
                label="Open this page from your bot"
                description="The URL is built from the bot this page was opened for."
            />
        {/if}
    </Card>
    <Note>
        A bot cannot set this itself, so its owner does it once. Keep the id in
        the URL: it tells this page which bot to configure.
    </Note>

    <Heading title="Questions" />
    <Card>
        {#each faq as item}
            <details>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
            </details>
        {/each}
    </Card>
</Screen>

<style>
details:not(:last-child) {
    box-shadow: inset 0 -1px 0 var(--ui-separator);
}
summary {
    list-style: none;
    padding: 15px var(--ui-gutter);
    font-size: var(--ui-body);
    cursor: pointer;
}
summary::-webkit-details-marker {
    display: none;
}
summary::after {
    content: "";
    float: right;
    width: 8px;
    height: 8px;
    margin-top: 6px;
    border-right: 2px solid var(--ui-muted);
    border-bottom: 2px solid var(--ui-muted);
    transform: rotate(-45deg);
}
details[open] summary::after {
    transform: rotate(45deg);
}
details p {
    margin: 0;
    padding: 0 var(--ui-gutter) 15px;
    font-size: var(--ui-note);
    line-height: 1.45;
    color: var(--ui-muted);
    overflow-wrap: anywhere;
}
</style>
