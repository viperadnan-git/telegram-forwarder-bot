<script lang="ts">
import RouteLink from "../components/RouteLink.svelte";
import RouteSkeleton from "../components/RouteSkeleton.svelte";
import { type Route, withDefaults } from "../types";
import Alert from "../ui/Alert.svelte";
import Card from "../ui/Card.svelte";
import Heading from "../ui/Heading.svelte";
import Hero from "../ui/Hero.svelte";
import Icon from "../ui/Icon.svelte";
import Note from "../ui/Note.svelte";
import Row from "../ui/Row.svelte";
import Screen from "../ui/Screen.svelte";

let {
    routes,
    loading,
    error,
    starting,
    onopen,
    onpick,
    onmanual,
    onhelp,
    onowner,
    onclone
}: {
    routes: Route[];
    loading: boolean;
    error: string;
    starting: boolean;
    onopen: (route: Route) => void;
    onpick: () => void;
    onmanual: () => void;
    onhelp: () => void;
    onowner: () => void;
    onclone: () => void;
} = $props();

const grouped = $derived.by(() => {
    const bySource = new Map<number, Route[]>();
    for (const route of routes) {
        const group = bySource.get(route.sourceChatId);
        if (group) group.push(route);
        else bySource.set(route.sourceChatId, [route]);
    }
    return [...bySource].sort(([a], [b]) => a - b);
});

/** One glyph per kind of non-default setting, so destinations can be told apart. */
function marks(route: Route): string[] {
    const c = withDefaults(route.config);
    const out: string[] = [];
    if (c.mode === "forward") out.push("forward");
    if (c.filters.whitelist.length) out.push("allow");
    if (c.filters.blacklist.length) out.push("block");
    if (
        c.caption.strip ||
        c.caption.removeLinks ||
        c.caption.removeMentions ||
        c.caption.prepend ||
        c.caption.append ||
        c.caption.replace.length
    )
        out.push("keyword");
    if (c.protectContent || c.silent || c.removeButtons) out.push("gear");
    return out;
}

const plural = (n: number, one: string, many = `${one}s`) =>
    `${n} ${n === 1 ? one : many}`;
</script>

<Screen credit>
    <Hero title="Echo Message">
        {#snippet glyph()}<Icon name="mark" size={46} />{/snippet}
        {#snippet lede()}
            {#if loading}
                &nbsp;
            {:else if routes.length}
                {plural(grouped.length, "source")} · {plural(routes.length, "destination")}
            {:else}
                Copy new messages from one chat into another
            {/if}
        {/snippet}
    </Hero>

    {#if error}
        <Alert>{error}</Alert>
    {/if}

    {#if loading}
        <RouteSkeleton destinations={2} />
        <RouteSkeleton />
    {:else if routes.length}
        {#each grouped as [source, dests] (source)}
            <RouteLink
                sourceChatId={source}
                sourceName={dests[0].sourceName}
                routes={dests}
                {marks}
                {onopen}
            />
        {/each}
    {/if}

    <Heading title="Add forwarding" />
    <Card>
        <Row
            label={starting ? "Opening the picker…" : "Pick from a list"}
            description="Choose chats from Telegram's list"
            chevron={!starting}
            disabled={starting}
            onclick={onpick}
        >
            {#snippet leading()}
                <Icon name={starting ? "spinner" : "channel"} size={22} />
            {/snippet}
        </Row>
        <Row
            label="Enter chats yourself"
            description="For a chat the picker does not list"
            chevron
            onclick={onmanual}
        >
            {#snippet leading()}<Icon name="keyword" size={22} />{/snippet}
        </Row>
    </Card>
    <Note>
        The picker lists channels where we are both admins, and groups I am in.
    </Note>

    <Heading title="This bot" />
    <Card>
        <Row label="How it works" chevron onclick={onhelp}>
            {#snippet leading()}<Icon name="help" size={22} />{/snippet}
        </Row>
        <Row label="Owner" chevron onclick={onowner}>
            {#snippet leading()}<Icon name="owner" size={22} />{/snippet}
        </Row>
        <Row label="Create your own bot" chevron onclick={onclone}>
            {#snippet leading()}<Icon name="key" size={22} />{/snippet}
        </Row>
    </Card>
</Screen>
