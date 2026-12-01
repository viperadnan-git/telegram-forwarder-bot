import type { Api } from "grammy";
import { GrammyError } from "grammy";
import type { ChatFullInfo } from "grammy/types";
import logger from "../lib/logger";
import type { ChatIssue, CheckFailure, RouteEnd } from "../schema";
import db, { type Health } from "../store";

// error_code is too coarse to act on — 400 covers both "chat not found" and
// "message text is empty" — so these rules match on description only.

export type Verdict =
    | { kind: "permanent"; status: ChatIssue }
    | { kind: "migrate"; toChatId: number }
    | { kind: "transient" };

// One message failed, not the route. Checked first, or "not enough rights to
// send photos" would match the text-rights rule below.
const CONTENT = [
    /not enough rights to send (photos|videos|video notes|documents|audios|voice messages|stickers|animations|games|polls|dice)/i,
    /message (text is empty|is too long)/i,
    /entities too long/i,
    /(wrong file identifier|invalid file id|file is too big)/i,
    /failed to get HTTP URL content/i,
    /message to (copy|forward) not found/i,
    /MESSAGE_ID_INVALID/i,
    /reply message not found/i
];

const PERMANENT: { test: RegExp; status: ChatIssue }[] = [
    // Not in the chat.
    { test: /bot was kicked from/i, status: "removed" },
    {
        test: /bot is not a member of/i,
        status: "removed"
    },
    { test: /bot was blocked by the user/i, status: "blocked" },
    {
        test: /bot can't initiate conversation with a user/i,
        status: "never_messaged"
    },
    {
        test: /bot can't send messages to bots/i,
        status: "is_bot"
    },
    { test: /user is deactivated/i, status: "deactivated" },
    {
        test: /chat not found/i,
        status: "gone"
    },
    { test: /PEER_ID_INVALID/i, status: "gone" },
    {
        test: /group (chat was deactivated|is deactivated)/i,
        status: "gone"
    },
    // Present, but cannot post.
    {
        test: /CHAT_WRITE_FORBIDDEN/i,
        status: "no_rights"
    },
    {
        test: /have no rights to send a message/i,
        status: "no_rights"
    },
    {
        test: /not enough rights to send text messages/i,
        status: "no_rights"
    },
    {
        test: /need administrator rights/i,
        status: "not_admin"
    },
    {
        test: /CHAT_ADMIN_REQUIRED/i,
        status: "not_admin"
    }
];

export function classify(err: unknown): Verdict {
    // Telegram never answered, so it said nothing about the chat.
    if (!(err instanceof GrammyError)) return { kind: "transient" };

    const text = err.description;

    // The new id is what makes this actionable, not the wording.
    const migrateTo = err.parameters?.migrate_to_chat_id;
    if (migrateTo) return { kind: "migrate", toChatId: migrateTo };

    if (CONTENT.some((re) => re.test(text))) return { kind: "transient" };

    for (const rule of PERMANENT) {
        if (rule.test.test(text)) {
            return { kind: "permanent", status: rule.status };
        }
    }

    // Telegram rewords errors; logging twice beats stopping a working route.
    return { kind: "transient" };
}

export type Role = RouteEnd;
// The chat travels back: the caller needs it to store, and getChat is paid for.
// A failure carries it too when getChat answered, so the name can still be kept.
export type Check =
    | { ok: true; chat: ChatFullInfo }
    | { ok: false; reason: CheckFailure; chat?: ChatFullInfo };

// A transient failure says nothing about the chat.
const why = (err: unknown): CheckFailure => {
    const verdict = classify(err);
    return verdict.kind === "permanent" ? verdict.status : "unavailable";
};

/**
 * The one gate for adding a route and resuming one. getChat proves a chat is
 * readable, not postable, and the picker's filters are client-side.
 */
export async function checkChat(
    api: Api,
    botId: number,
    chat: ChatFullInfo,
    role: Role
): Promise<Check> {
    // Untestable without messaging them; delivery reports the truth.
    if (chat.type === "private") return { ok: true, chat };

    let member: Awaited<ReturnType<Api["getChatMember"]>>;
    try {
        member = await api.getChatMember(chat.id, botId);
    } catch (err) {
        return { ok: false, reason: why(err), chat };
    }
    const fail = (reason: CheckFailure): Check => ({ ok: false, reason, chat });

    if (member.status === "left" || member.status === "kicked") {
        return fail("removed");
    }

    if (chat.type === "channel") {
        // A non-admin bot neither sees channel posts nor sends any.
        if (member.status !== "administrator") return fail("not_admin");
        if (role === "destination" && !member.can_post_messages) {
            return fail("no_rights");
        }
        return { ok: true, chat };
    }

    // A group member that may not send still reads every message.
    if (role === "destination") {
        if (member.status === "restricted" && !member.can_send_messages) {
            return fail("no_rights");
        }
        // A plain member is bound by the group's own defaults.
        if (
            member.status === "member" &&
            chat.permissions?.can_send_messages === false
        ) {
            return fail("no_rights");
        }
    }

    return { ok: true, chat };
}

export async function checkChatId(
    api: Api,
    botId: number,
    chatId: number,
    role: Role,
    // Telegram hands back one new id, so a second migrate is a loop, not a hop.
    followMigration = true
): Promise<Check> {
    let chat: ChatFullInfo;
    try {
        chat = await api.getChat(chatId);
    } catch (err) {
        const verdict = classify(err);
        // No message in flight to retry, unlike the send path.
        if (verdict.kind === "migrate" && followMigration) {
            logger.info(`Chat ${chatId} migrated to ${verdict.toChatId}`);
            await db.migrateChat(chatId, verdict.toChatId);
            return checkChatId(api, botId, verdict.toChatId, role, false);
        }
        return { ok: false, reason: why(err) };
    }
    return checkChat(api, botId, chat, role);
}

/** What one end proved. `unknown`: Telegram did not answer, or cannot until a send. */
export type EndState =
    | { state: "ok" }
    | { state: "unknown"; why: "private" | "unavailable" }
    | { state: "broken"; issue: ChatIssue };

/** `vouched`: an event already proved this chat, which a private one cannot. */
export function endState(check: Check, vouched = false): EndState {
    if (!check.ok) {
        return check.reason === "unavailable"
            ? { state: "unknown", why: "unavailable" }
            : { state: "broken", issue: check.reason };
    }
    if (check.chat.type === "private" && !vouched) {
        return { state: "unknown", why: "private" };
    }
    return { state: "ok" };
}

/**
 * What a route should become given both ends; `undefined` leaves it. Stops as
 * well as revives, but revives only on proof from both ends, and never
 * touches a pause the owner chose.
 */
export function decide(
    route: Health,
    source: EndState,
    dest: EndState
): Health | undefined {
    if (route.status === "paused") return undefined;

    const next = (end: EndState, had: ChatIssue | null) =>
        end.state === "broken" ? end.issue : end.state === "ok" ? null : had;
    const sourceIssue = next(source, route.sourceIssue);
    const destIssue = next(dest, route.destIssue);
    const running = route.status === "active";

    let health: Health;
    if (sourceIssue || destIssue) {
        // The reason on show stays while it still holds.
        const keep =
            !running &&
            (route.status === sourceIssue || route.status === destIssue);
        health = {
            status: keep ? route.status : (destIssue ?? sourceIssue)!,
            sourceIssue,
            destIssue
        };
    } else if (!running && source.state === "ok" && dest.state === "ok") {
        health = { status: "active", sourceIssue: null, destIssue: null };
    } else if (running) {
        return undefined;
    } else {
        health = { status: route.status, sourceIssue, destIssue };
    }

    const same =
        health.status === route.status &&
        health.sourceIssue === route.sourceIssue &&
        health.destIssue === route.destIssue;
    return same ? undefined : health;
}

type Checkable = Health & {
    id: string;
    sourceChatId: number;
    destChatId: number;
};

/** Both ends of a route, live. Shares answers across routes of one batch. */
export async function checkEnds(
    api: Api,
    botId: number,
    route: Pick<Checkable, "sourceChatId" | "destChatId">,
    cache = new Map<string, Promise<Check>>()
) {
    const check = (chatId: number, role: Role) => {
        const key = `${chatId}:${role}`;
        let hit = cache.get(key);
        if (!hit) {
            hit = checkChatId(api, botId, chatId, role);
            cache.set(key, hit);
        }
        return hit;
    };
    // Sequential: a chat that migrates is rewritten by the first check.
    const source = await check(route.sourceChatId, "source");
    const dest = await check(route.destChatId, "destination");
    return { source, dest };
}

/**
 * Checks each route's two chats and makes the route say what they answered.
 * ponytail: sequential, a few calls per route; batch it if one user ever
 * refreshes hundreds at once.
 */
export async function reconcileRoutes(
    api: Api,
    botId: number,
    routes: Checkable[],
    vouched?: number
) {
    const cache = new Map<string, Promise<Check>>();
    const checks: Check[] = [];
    let revived = 0;
    let stopped = 0;
    // Paused routes are still checked: the caller keeps their names fresh.
    for (const route of routes) {
        const { source, dest } = await checkEnds(api, botId, route, cache);
        checks.push(source, dest);
        const health = decide(
            route,
            endState(source, route.sourceChatId === vouched),
            endState(dest, route.destChatId === vouched)
        );
        if (!health) continue;
        await db.setHealth(botId, route.id, health);
        if (health.status === "active") revived++;
        else if (route.status === "active") stopped++;
    }
    return { revived, stopped, checks };
}
