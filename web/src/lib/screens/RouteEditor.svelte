<script lang="ts">
import { untrack } from "svelte";
import {
    defaultConfig,
    isBlankReplacement,
    isBlankRule,
    isStopped,
    pruneConfig,
    replacementIssue,
    ruleIssue,
    statusLabel
} from "$schema";
import * as api from "../api";
import ChatId from "../components/ChatId.svelte";
import Deliveries from "../components/Deliveries.svelte";
import RouteLink from "../components/RouteLink.svelte";
import RoutePath from "../components/RoutePath.svelte";
import RulePane from "../components/RulePane.svelte";
import type { Pane } from "../router";
import { requestChat, TOO_OLD } from "../telegram";
import {
    brokenEnds,
    type Route,
    type RouteConfig,
    type RouteEnd,
    type Rule,
    relativeTime,
    withDefaults
} from "../types";
import Alert from "../ui/Alert.svelte";
import Avatar from "../ui/Avatar.svelte";
import Card from "../ui/Card.svelte";
import Choices from "../ui/Choices.svelte";
import { alert, ask } from "../ui/confirm.svelte";
import HeaderAction from "../ui/HeaderAction.svelte";
import Heading from "../ui/Heading.svelte";
import Icon from "../ui/Icon.svelte";
import IconButton from "../ui/IconButton.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Segmented from "../ui/Segmented.svelte";
import Sheet from "../ui/Sheet.svelte";
import StableText from "../ui/StableText.svelte";
import Toggle from "../ui/Toggle.svelte";

let {
    route,
    pane,
    onpane,
    onsave,
    onclose,
    ondelete,
    ondirty,
    onrefresh,
    refreshing,
    onfixed,
    onreread
}: {
    route: Route;
    pane: Pane | null;
    onpane: (pane: Pane | null) => void;
    onsave: (patch: { config: RouteConfig; status?: string }) => Promise<void>;
    onclose: () => void;
    ondelete: () => Promise<void>;
    ondirty: (dirty: boolean) => void;
    onrefresh: () => void;
    refreshing: boolean;
    onfixed: (end?: RouteEnd) => Promise<void>;
    onreread: () => Promise<void>;
} = $props();

// Seeded once: the parent keys this component on route.id, so a different
// route remounts rather than reusing this state.
let config = $state<RouteConfig>(untrack(() => withDefaults(route.config)));
const openedActive = untrack(() => route.status === "active");
let active = $state(openedActive);
let saving = $state(false);

// An empty box and an absent field are the same stored config, so typing a
// character and deleting it is not an edit.
const fingerprint = (config: RouteConfig, active: boolean) =>
    JSON.stringify({ config, active }, (_, v) => (v === "" ? undefined : v));

const opened = untrack(() =>
    fingerprint(withDefaults(route.config), openedActive)
);
const snapshot = $derived($state.snapshot(config));
const dirty = $derived(fingerprint(snapshot, active) !== opened);

$effect(() => ondirty(dirty));

const changed = $derived(relativeTime(route.updatedAt));
const delivered = $derived(relativeTime(route.lastForwardedAt ?? undefined));

// Stopped by a failure, not paused by the owner.
const stopped = $derived(isStopped(route.status));

type Kind = "channel" | "group";
const KINDS = [
    { value: "channel", label: "Channel", icon: "channel" },
    { value: "group", label: "Group", icon: "group" }
];

const broken = $derived(brokenEnds(route));
const culprit = $derived(broken.map((b) => b.name).join(" and "));
// A person cannot be re-added from here; only groups and channels can.
const repairs = $derived(
    broken
        .filter((b) => b.type && b.type !== "private")
        .map((b) => ({
            ...b,
            kind: (b.type === "channel" ? "channel" : "group") as Kind
        }))
);

// The chat being connected, so one row waits without the others going quiet.
let fixing = $state<number | "chooser" | null>(null);

async function fix(kind: Kind, at: number | "chooser", end?: RouteEnd) {
    if (fixing !== null) return;
    fixing = at;
    try {
        const buttons = await api.pickButtons(end ?? "destination", true);
        const picked = await requestChat(buttons[kind]);
        if (picked === "unsupported") await alert("Update Telegram", TOO_OLD);
        else if (picked === "picked") await onfixed(end);
        else if (picked === "unknown") await onreread();
    } catch (e: any) {
        await alert("That did not work", e.message);
    } finally {
        fixing = null;
    }
}

// Surfaced here so the save does not fail server-side instead.
const transforms = $derived(
    config.caption.strip ||
        config.caption.removeLinks ||
        config.caption.removeMentions ||
        config.caption.replace.length > 0 ||
        !!config.caption.prepend ||
        !!config.caption.append
);
const conflict = $derived(
    config.mode === "forward" && (transforms || config.removeButtons)
);

// A row not filled in yet is not an error: it is dropped on save.
const bad = (rules: Rule[]) =>
    rules.filter((r) => !isBlankRule(r) && ruleIssue(r)).length;

const badAllow = $derived(bad(config.filters.whitelist));
const badBlock = $derived(bad(config.filters.blacklist));
const badRules = $derived(badAllow + badBlock);
const badReplacements = $derived(
    config.caption.replace.filter(
        (r) => !isBlankReplacement(r) && replacementIssue(r)
    ).length
);
const incomplete = $derived(badRules + badReplacements > 0);

// Leaves the status alone: resuming a paused destination would start
// delivering, which is not what "reset the settings" implies.
const DEFAULTS = JSON.stringify(defaultConfig());
const isDefault = $derived(JSON.stringify(snapshot) === DEFAULTS);

async function reset() {
    const ok = await ask(
        "Reset to defaults?",
        [
            "Every filter and text rule here is cleared, and messages go back to a plain copy.",
            "Nothing is saved until you tap Save."
        ],
        "Reset"
    );
    if (ok) config = defaultConfig();
}

async function save() {
    saving = true;
    try {
        await onsave({
            config: pruneConfig(snapshot as RouteConfig),
            // Only when the switch moved: sending "paused" for an untouched
            // stopped route would overwrite why it stopped.
            ...(active === openedActive
                ? {}
                : { status: active ? "active" : "paused" })
        });
        onclose();
    } catch (e: any) {
        await alert("Could not save", e.message);
    } finally {
        saving = false;
    }
}

const count = (n: number) => (n === 0 ? "None" : `${n}`);

const addedText = $derived(
    config.caption.prepend && config.caption.append
        ? "Above and below"
        : config.caption.prepend
          ? "Above"
          : config.caption.append
            ? "Below"
            : "None"
);
</script>

{#snippet modeHint()}
    <StableText
        active={config.mode}
        options={{
            copy: "Sent as a new message",
            forward: "Shows “Forwarded from”"
        }}
    />
{/snippet}

{#snippet statusHint()}
    <StableText
        active={active ? "on" : stopped ? "stopped" : "paused"}
        options={{
            on: "New messages are copied to this destination",
            stopped: "Stopped because sending failed",
            paused: "Paused — nothing is sent to this destination"
        }}
    />
{/snippet}

{#snippet saveAction()}
    <HeaderAction
        label="Save"
        prominent
        disabled={saving || conflict || incomplete}
        onclick={save}
    >
        {#snippet leading()}
            <Icon name={saving ? "spinner" : "check"} size={16} />
        {/snippet}
    </HeaderAction>
{/snippet}

<Sheet title="Destination" onback={onclose} action={saveAction}>
    <RoutePath
        sourceChatId={route.sourceChatId}
        sourceName={route.sourceName}
        destChatId={route.destChatId}
        destName={String(route.destName || route.destChatId)}
        tone={openedActive ? "on" : stopped ? "bad" : "off"}
    />
    {@const from = route.sourceName || route.sourceChatId}
    {@const to = route.destName || route.destChatId}
    <p class="lede">
        {#if openedActive}
            Every new message in <b>{from}</b> is copied to <b>{to}</b>.
        {:else if stopped}
            {statusLabel(route.status)}{#if culprit}: <b>{culprit}</b>{/if} —
            nothing goes from <b>{from}</b> to <b>{to}</b>.
        {:else}
            Paused — nothing goes from <b>{from}</b> to <b>{to}</b>.
        {/if}
    </p>

    <Heading title="Route">
        {#snippet trailing()}
            <!-- Two chats, so one tap costs two getChat calls at most. -->
            <IconButton
                name={refreshing ? "spinner" : "refresh"}
                label="Refresh chat names"
                disabled={refreshing}
                onclick={onrefresh}
            />
        {/snippet}
    </Heading>
    <RouteLink
        sourceChatId={route.sourceChatId}
        sourceName={route.sourceName}
        routes={[route]}
    />
    {#if changed}
        <Note>Changed {changed}</Note>
    {/if}

    {#if stopped}
        <Alert>
            I stopped this forward: {statusLabel(route.status)}{#if culprit}
                — <b>{culprit}</b>{/if}.
        </Alert>
        {#if repairs.length}
            <Card>
                {#each repairs as fixme (fixme.chatId)}
                    {@const waiting = fixing === fixme.chatId}
                    <Row
                        label={fixme.name}
                        value={waiting ? "" : "Connect"}
                        valueTone="accent"
                        strong
                        chevron={!waiting}
                        disabled={fixing !== null && !waiting}
                        onclick={() => fix(fixme.kind, fixme.chatId, fixme.end)}
                    >
                        {#snippet leading()}
                            <Avatar
                                chatId={fixme.chatId}
                                name={fixme.name}
                                size="var(--ui-avatar)"
                            />
                        {/snippet}
                        {#snippet detail()}
                            {#if waiting}
                                Waiting for Telegram…
                            {:else}
                                <span class="whatis">
                                    <ChatId id={fixme.chatId} />
                                    <span class="dot">·</span>
                                    {fixme.end === "source"
                                        ? "Source"
                                        : "Destination"}
                                </span>
                            {/if}
                        {/snippet}
                        {#snippet trailing()}
                            {#if waiting}<Icon name="spinner" size={18} />{/if}
                        {/snippet}
                    </Row>
                {/each}
            </Card>
            <Note>
                {#if repairs.length > 1}
                    Both ends need me back. Telegram will ask you to confirm
                    each one.
                {:else}
                    Telegram will ask you to confirm, then put me back with the
                    rights this forward needs.
                {/if}
            </Note>
        {:else if broken.length}
            <Note>
                Ask that person to start me again, then switch this forward back on.
            </Note>
        {:else if fixing === "chooser"}
            <Card>
                <Row label="Waiting for Telegram…">
                    {#snippet leading()}<Icon name="spinner" size={20} />{/snippet}
                </Row>
            </Card>
        {:else}
            <!-- Stopped before ends were recorded: ask which kind of chat. -->
            <Card>
                <Choices
                    options={KINDS}
                    onpick={(kind) => fix(kind as Kind, "chooser")}
                />
            </Card>
            <Note>
                Telegram will ask which chat, and add me there with the rights
                this forward needs. Pick the one this forward uses.
            </Note>
        {/if}
    {/if}

    <Heading title="Status" />
    <Card>
        <Row label="Forwarding active">
            {#snippet detail()}{@render statusHint()}{/snippet}
            {#snippet trailing()}<Toggle bind:checked={active} label="Forwarding active" />{/snippet}
        </Row>
        <Deliveries forwarded={route.forwarded} last={delivered} />
    </Card>

    <Heading title="Delivery" />
    <Card>
        <Row label="How to send">
            {#snippet detail()}{@render modeHint()}{/snippet}
            {#snippet trailing()}
                <Segmented
                    bind:value={config.mode}
                    options={[
                        { value: "copy", label: "Copy" },
                        { value: "forward", label: "Forward" }
                    ]}
                />
            {/snippet}
        </Row>
        <Row label="Restrict saving" description="Nobody can save the media or copy the text">
            {#snippet trailing()}<Toggle bind:checked={config.protectContent} label="Restrict saving" />{/snippet}
        </Row>
        <Row label="Send silently" description="Arrives without a notification sound">
            {#snippet trailing()}<Toggle bind:checked={config.silent} label="Send silently" />{/snippet}
        </Row>
        <Row label="Remove buttons" description="Drop the buttons under the original message">
            {#snippet trailing()}<Toggle bind:checked={config.removeButtons} label="Remove buttons" />{/snippet}
        </Row>
    </Card>

    {#if conflict}
        <Alert>
            Forward sends the original as it is, so it cannot change the text
            or drop buttons. Switch to Copy, or turn those off.
        </Alert>
    {/if}

    <Heading title="Filters" />
    <Card>
        <Row
            label="Allow only"
            value={count(config.filters.whitelist.length)}
            valueTone={badAllow ? "danger" : ""}
            chevron
            onclick={() => onpane("allow")}
        >
            {#snippet leading()}<Icon name="allow" size={22} />{/snippet}
        </Row>
        <Row
            label="Never forward"
            value={count(config.filters.blacklist.length)}
            valueTone={badBlock ? "danger" : ""}
            chevron
            onclick={() => onpane("block")}
        >
            {#snippet leading()}<Icon name="block" size={22} />{/snippet}
        </Row>
    </Card>
    <Note>
        With no allow rules everything gets through. Blocking always wins.
    </Note>

    <Heading title="Caption" />
    <Card>
        <Row label="Remove caption" description="Send the media with no text at all">
            {#snippet trailing()}<Toggle bind:checked={config.caption.strip} label="Remove caption" />{/snippet}
        </Row>
        {#if !config.caption.strip}
            <Row label="Remove links">
                {#snippet trailing()}<Toggle bind:checked={config.caption.removeLinks} label="Remove links" />{/snippet}
            </Row>
            <Row label="Remove @mentions">
                {#snippet trailing()}<Toggle bind:checked={config.caption.removeMentions} label="Remove @mentions" />{/snippet}
            </Row>
        {/if}
    </Card>

    {#if !config.caption.strip}
        <Card>
            <Row
                label="Added text"
                value={addedText}
                chevron
                onclick={() => onpane("text")}
            >
                {#snippet leading()}<Icon name="keyword" size={22} />{/snippet}
            </Row>
        </Card>
        <Note>
            Your own text above and below the caption, each on its own line.
        </Note>

        <Card>
            <Row
                label="Find and replace"
                value={count(config.caption.replace.length)}
                valueTone={badReplacements ? "danger" : ""}
                chevron
                onclick={() => onpane("replace")}
            >
                {#snippet leading()}<Icon name="replace" size={22} />{/snippet}
            </Row>
        </Card>
        <Note>
            Bold, links and other formatting are kept and re-aligned around your
            edits.
        </Note>
    {/if}

    {#if incomplete}
        <Alert>
            {#if badRules}
                {badRules === 1 ? "A rule needs" : `${badRules} rules need`}
                finishing.
            {/if}
            {#if badReplacements}
                {badReplacements === 1
                    ? "A replacement needs"
                    : `${badReplacements} replacements need`} finishing.
            {/if}
        </Alert>
    {/if}

    <Card>
        <Row
            label="Try your rules"
            description="Preview a message before saving"
            chevron
            onclick={() => onpane("test")}
        >
            {#snippet leading()}<Icon name="tryout" size={22} />{/snippet}
        </Row>
    </Card>

    <Heading title="Actions" />
    <Card>
        <Row
            label="Save changes"
            tone="accent"
            disabled={saving || conflict || incomplete}
            onclick={save}
        >
            {#snippet leading()}
                <Icon name={saving ? "spinner" : "check"} size={22} />
            {/snippet}
        </Row>
        <Row
            label="Reset to defaults"
            disabled={isDefault || saving}
            onclick={reset}
        >
            {#snippet leading()}<Icon name="undo" size={22} />{/snippet}
        </Row>
        <Row label="Delete this destination" tone="danger" onclick={ondelete}>
            {#snippet leading()}<Icon name="trash" size={22} />{/snippet}
        </Row>
    </Card>
    <Note>Deleting leaves the source forwarding to its other destinations.</Note>
</Sheet>

{#if pane}
    <RulePane
        {pane}
        bind:config
        from={String(route.sourceName || route.sourceChatId)}
        onclose={() => onpane(null)}
    />
{/if}

<style>
.whatis {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
}
/* Matches the id beside it, or the two sit on different baselines. */
.whatis .dot {
    font-size: var(--ui-id);
}
.lede {
    margin: -6px auto 0;
    max-width: min(18rem, 100% - 2.5rem);
    text-align: center;
    text-wrap: balance;
    font-size: var(--ui-note);
    line-height: 1.4;
    color: var(--ui-muted);
}
</style>
