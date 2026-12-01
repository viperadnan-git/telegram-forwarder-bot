import type { Api } from "grammy";
import type {
    ChatAdministratorRights,
    KeyboardButton,
    ReplyKeyboardMarkup
} from "grammy/types";
import { type BotContext, miniAppUrl } from "../bot";
import { checkChatId, reconcileRoutes } from "../forwarding/health";
import logger from "../lib/logger";
import { chatTitle, escapeHtml } from "../lib/utils";
import { checkLabel } from "../schema";
import db from "../store";

/**
 * Native chat picker: a `request_chat` reply-keyboard button returns a
 * `chat_shared` service message carrying the id.
 *
 * ponytail: pending source kept in process. On serverless the two taps can
 * land in different invocations; move it to a draft row if that matters.
 */

const REQUEST = {
    SOURCE_CHANNEL: 1,
    SOURCE_GROUP: 2,
    DEST_CHANNEL: 3,
    DEST_GROUP: 4,
    // Opened from the Mini App: the pick is recorded for the app to read back,
    // not answered in the chat.
    APP_SOURCE_CHANNEL: 11,
    APP_SOURCE_GROUP: 12,
    APP_DEST_CHANNEL: 13,
    APP_DEST_GROUP: 14,
    // Not a pick: request_chat grants the rights it asks for, so it is how
    // the bot is put back into a chat it was removed from or demoted in.
    FIX_SOURCE_CHANNEL: 21,
    FIX_SOURCE_GROUP: 22,
    FIX_DEST_CHANNEL: 23,
    FIX_DEST_GROUP: 24
} as const;

type Role = "source" | "destination";

const PENDING_TTL_MS = 10 * 60 * 1000;

// chatId is null between /set and the first pick, so /cancel can see the flow.
type Pending = { chatId: number | null; name: string; at: number };
const pending = new Map<string, Pending>();

const key = (botId: number, userId: number) => `${botId}:${userId}`;

function takePending(botId: number, userId: number): Pending | undefined {
    const k = key(botId, userId);
    const entry = pending.get(k);
    if (!entry) return;
    if (Date.now() - entry.at > PENDING_TTL_MS) {
        pending.delete(k);
        return;
    }
    return entry;
}

/**
 * `bot_is_member` is ignored for channels — requestPeerTypeBroadcast has no
 * `bot_participant` field. Admin rights are the working filter, and a bot must
 * be an admin to see channel posts anyway.
 */
const adminRights = (
    extra: Partial<ChatAdministratorRights> = {}
): ChatAdministratorRights => ({
    is_anonymous: false,
    // All-false is rejected with ADMIN_RIGHTS_EMPTY. can_manage_chat is implied
    // by any other privilege, so it means "is an admin" without demanding one.
    can_manage_chat: true,
    can_delete_messages: false,
    can_manage_video_chats: false,
    can_restrict_members: false,
    can_promote_members: false,
    can_change_info: false,
    can_invite_users: false,
    can_post_stories: false,
    can_edit_stories: false,
    can_delete_stories: false,
    can_send_welcome_messages: false,
    ...extra
});

function pickerButton(
    requestId: number,
    channel: boolean,
    role: Role,
    fix = false
): KeyboardButton.RequestChatButton {
    const labels = { request_title: true, request_username: true };
    // A fix must list the group the bot was removed from, so it asks for admin
    // rights, which also puts the bot back, instead of filtering on membership.
    if (!channel && !fix) {
        return {
            text: "Group",
            request_chat: {
                request_id: requestId,
                chat_is_channel: false,
                bot_is_member: true,
                ...labels
            }
        };
    }
    const rights = adminRights(
        role === "destination" ? { can_post_messages: true } : {}
    );
    return {
        text: channel ? "Channel" : "Group",
        request_chat: {
            request_id: requestId,
            chat_is_channel: channel,
            bot_administrator_rights: rights,
            // Required alongside bot rights, and must be a superset, or
            // Telegram returns USER_RIGHTS_MISSING.
            user_administrator_rights: rights,
            ...labels
        }
    };
}

function keyboard(
    channelId: number,
    groupId: number,
    role: Role
): ReplyKeyboardMarkup {
    return {
        keyboard: [
            [
                pickerButton(channelId, true, role),
                pickerButton(groupId, false, role)
            ]
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
        input_field_placeholder: "Pick a chat above"
    };
}

export const sourceKeyboard = () =>
    keyboard(REQUEST.SOURCE_CHANNEL, REQUEST.SOURCE_GROUP, "source");

const destinationKeyboard = () =>
    keyboard(REQUEST.DEST_CHANNEL, REQUEST.DEST_GROUP, "destination");

/** Drops a half-finished pick. Returns false if there was nothing to drop. */
export function cancelPicker(botId: number, userId: number): boolean {
    return pending.delete(key(botId, userId));
}

/** Nothing else sweeps the map, and an abandoned /set never comes back. */
function dropExpired() {
    const cutoff = Date.now() - PENDING_TTL_MS;
    for (const [k, entry] of pending) {
        if (entry.at < cutoff) pending.delete(k);
    }
    for (const [k, entry] of appPicks) {
        if (entry.at < cutoff) appPicks.delete(k);
    }
}

export type PickedChat = { chatId: number; name: string };
export type AppPicks = {
    source: PickedChat | null;
    dest: PickedChat | null;
    error: string | null;
};

// ponytail: in process, like `pending`. A restart mid-pick means picking again.
const appPicks = new Map<string, AppPicks & { at: number }>();

export function readPicks(botId: number, userId: number): AppPicks {
    const entry = appPicks.get(key(botId, userId));
    if (!entry || Date.now() - entry.at > PENDING_TTL_MS) {
        return { source: null, dest: null, error: null };
    }
    return { source: entry.source, dest: entry.dest, error: entry.error };
}

export const clearPicks = (botId: number, userId: number) =>
    appPicks.delete(key(botId, userId));

function updatePicks(
    botId: number,
    userId: number,
    change: (picks: AppPicks) => AppPicks
) {
    appPicks.set(key(botId, userId), {
        ...change(readPicks(botId, userId)),
        at: Date.now()
    });
}

/**
 * Buttons the Mini App opens with WebApp.requestChat. The end is forgotten
 * first, so the app can tell the new pick has landed by it filling again.
 */
export async function preparePicker(
    api: Api,
    botId: number,
    userId: number,
    role: Role,
    fix = false
) {
    dropExpired();
    if (fix) {
        const [channelId, groupId] =
            role === "source"
                ? [REQUEST.FIX_SOURCE_CHANNEL, REQUEST.FIX_SOURCE_GROUP]
                : [REQUEST.FIX_DEST_CHANNEL, REQUEST.FIX_DEST_GROUP];
        const [channel, group] = await Promise.all([
            api.savePreparedKeyboardButton(
                userId,
                pickerButton(channelId, true, role, true)
            ),
            api.savePreparedKeyboardButton(
                userId,
                pickerButton(groupId, false, role, true)
            )
        ]);
        return { channel: channel.id, group: group.id };
    }
    updatePicks(botId, userId, (p) => ({
        ...p,
        [role === "source" ? "source" : "dest"]: null,
        error: null
    }));
    const [channelId, groupId] =
        role === "source"
            ? [REQUEST.APP_SOURCE_CHANNEL, REQUEST.APP_SOURCE_GROUP]
            : [REQUEST.APP_DEST_CHANNEL, REQUEST.APP_DEST_GROUP];
    const [channel, group] = await Promise.all([
        api.savePreparedKeyboardButton(
            userId,
            pickerButton(channelId, true, role)
        ),
        api.savePreparedKeyboardButton(
            userId,
            pickerButton(groupId, false, role)
        )
    ]);
    return { channel: channel.id, group: group.id };
}

const APP_ROLES: Record<number, Role> = {
    [REQUEST.APP_SOURCE_CHANNEL]: "source",
    [REQUEST.APP_SOURCE_GROUP]: "source",
    [REQUEST.APP_DEST_CHANNEL]: "destination",
    [REQUEST.APP_DEST_GROUP]: "destination"
};

/** Records an app pick instead of replying: the app polls for it. */
export async function recordAppPick(
    api: Api,
    botId: number,
    userId: number,
    shared: {
        request_id: number;
        chat_id: number;
        title?: string;
        username?: string;
    }
) {
    const role = APP_ROLES[shared.request_id];
    const name = shared.title ?? shared.username ?? String(shared.chat_id);

    // The picker's rights filter is client-side only.
    const check = await checkChatId(api, botId, shared.chat_id, role);
    if (!check.ok) {
        logger.info(`App-picked chat ${shared.chat_id}: ${check.reason}`);
        updatePicks(botId, userId, (p) => ({
            ...p,
            error: `${name} will not work: ${checkLabel(check.reason)}.`
        }));
        return;
    }

    // The route FKs to this row, and chat_shared carries no type.
    await db.saveChat({
        chatId: check.chat.id,
        title: chatTitle(check.chat),
        username: check.chat.username,
        type: check.chat.type
    });
    const picked = {
        chatId: check.chat.id,
        name: chatTitle(check.chat) || name
    };
    updatePicks(botId, userId, (p) => ({
        ...p,
        [role === "source" ? "source" : "dest"]: picked,
        error: null
    }));
}

const FIX_IDS = new Set<number>([
    REQUEST.FIX_SOURCE_CHANNEL,
    REQUEST.FIX_SOURCE_GROUP,
    REQUEST.FIX_DEST_CHANNEL,
    REQUEST.FIX_DEST_GROUP
]);

/**
 * my_chat_member reports a repair only when membership changed; granting a
 * missing right to a bot already there may say nothing. So it finishes here.
 */
async function repair(api: Api, botId: number, chatId: number) {
    const stuck = (await db.routesForChat(botId, chatId)).filter(
        (r) => r.status !== "active" && r.status !== "paused"
    );
    const { revived } = await reconcileRoutes(api, botId, stuck);
    if (revived) logger.info(`Chat ${chatId} repaired: ${revived} revived`);
}

export async function startPicker(ctx: BotContext) {
    dropExpired();
    pending.set(key(ctx.me.id, ctx.from?.id ?? 0), {
        chatId: null,
        name: "",
        at: Date.now()
    });
    await ctx.reply(
        "<b>Step 1 of 2</b> — the chat to forward <b>from</b>.\n\n" +
            "<i>Channels need both of us to be administrators. Groups just need me in " +
            "them. /cancel to stop.</i>",
        { reply_markup: sourceKeyboard() }
    );
}

export default async function chat_shared_handler(ctx: BotContext) {
    const shared = ctx.msg?.chat_shared;
    const userId = ctx.from?.id;
    if (!shared || !userId) return;

    if (FIX_IDS.has(shared.request_id)) {
        await repair(ctx.api, ctx.me.id, shared.chat_id).catch((err) =>
            logger.error(`Repair failed: ${err.message}`)
        );
        return;
    }

    if (shared.request_id in APP_ROLES) {
        await recordAppPick(ctx.api, ctx.me.id, userId, shared).catch((err) => {
            logger.error(`App pick failed: ${err.message}`);
            updatePicks(ctx.me.id, userId, (p) => ({
                ...p,
                error: "Something went wrong. Try picking again."
            }));
        });
        return;
    }

    const name = shared.title ?? shared.username ?? String(shared.chat_id);
    const isSource =
        shared.request_id === REQUEST.SOURCE_CHANNEL ||
        shared.request_id === REQUEST.SOURCE_GROUP;

    // The keyboard's rights filter is client-side only.
    const check = await checkChatId(
        ctx.api,
        ctx.me.id,
        shared.chat_id,
        isSource ? "source" : "destination"
    );
    if (!check.ok) {
        logger.info(`Picked chat ${shared.chat_id}: ${check.reason}`);
        await ctx.reply(
            `<b>${escapeHtml(name)}</b> will not work: ` +
                `${escapeHtml(checkLabel(check.reason))}. Fix that, then send /set again.`,
            { reply_markup: { remove_keyboard: true } }
        );
        return;
    }

    // chat_shared has no type, and no title unless request_title was granted.
    // Not swallowed: the route FKs to this row.
    try {
        await db.saveChat({
            chatId: check.chat.id,
            title: chatTitle(check.chat),
            username: check.chat.username,
            type: check.chat.type
        });
    } catch (err: any) {
        logger.error(`Could not save chat ${check.chat.id}: ${err.message}`);
        await ctx.reply("Something went wrong. Send /set to start again.", {
            reply_markup: { remove_keyboard: true }
        });
        return;
    }

    if (isSource) {
        pending.set(key(ctx.me.id, userId), {
            chatId: shared.chat_id,
            name,
            at: Date.now()
        });
        await ctx.reply(
            `Source: <b>${escapeHtml(name)}</b>\n\n` +
                "<b>Step 2 of 2</b> — choose the chat to forward <b>to</b>.",
            { reply_markup: destinationKeyboard() }
        );
        return;
    }

    const source = takePending(ctx.me.id, userId);
    if (!source || source.chatId === null) {
        await ctx.reply("That took too long. Send /set to start again.", {
            reply_markup: { remove_keyboard: true }
        });
        return;
    }
    pending.delete(key(ctx.me.id, userId));

    if (source.chatId === shared.chat_id) {
        await ctx.reply(
            "A chat cannot forward to itself. Send /set to start again.",
            { reply_markup: { remove_keyboard: true } }
        );
        return;
    }

    await db.setChatMap(ctx.me.id, source.chatId, shared.chat_id);

    // reply_markup holds one value, so this carries either the Settings button
    // or the removal; the picker keyboard is one_time_keyboard regardless.
    const url = miniAppUrl(ctx.me.id);
    await ctx.reply(
        `Forwarding <b>${escapeHtml(source.name)}</b> → ` +
            `<b>${escapeHtml(name)}</b>.\n\n` +
            "Filters and caption rules are in Settings.",
        {
            reply_markup: url
                ? {
                      inline_keyboard: [
                          [{ text: "Open settings", web_app: { url } }]
                      ]
                  }
                : { remove_keyboard: true }
        }
    );
}
