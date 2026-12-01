import type { Chat, ChatMemberUpdated } from "grammy/types";
import type { BotContext } from "../bot";
import { reconcileRoutes } from "../forwarding/health";
import logger from "../lib/logger";
import type { ChatIssue } from "../schema";
import db from "../store";

/**
 * Telegram reports the bot's own membership changing, so a removal stops the
 * routes at once instead of on the next failed delivery, and coming back
 * revives them once both ends check out. Private chats report only block and
 * unblock.
 */

// Losing the right to send breaks a destination but not a source: the bot can
// still read. Losing membership breaks both.
type Scope = "any" | "destination";

function stopFor(
    chat: Chat,
    member: ChatMemberUpdated["new_chat_member"]
): { status: ChatIssue; scope: Scope } | undefined {
    if (member.status === "kicked") {
        return {
            status: chat.type === "private" ? "blocked" : "removed",
            scope: "any"
        };
    }
    if (member.status === "left") return { status: "removed", scope: "any" };

    if (member.status === "restricted" && !member.can_send_messages) {
        return { status: "no_rights", scope: "destination" };
    }
    // A demoted bot sees no channel posts and can send none either.
    if (chat.type === "channel" && member.status !== "administrator") {
        return { status: "not_admin", scope: "any" };
    }
    return undefined;
}

export default async function my_chat_member_handler(ctx: BotContext) {
    const update = ctx.myChatMember;
    if (!update) return;
    const chat = update.chat;

    const stop = stopFor(chat, update.new_chat_member);
    if (stop) {
        const count = await db.stopRoutesForChat(
            ctx.me.id,
            chat.id,
            stop.status,
            stop.scope
        );
        if (count) {
            logger.info(
                `Chat ${chat.id} is now ${update.new_chat_member.status}: ` +
                    `${count} route(s) stopped as ${stop.status}`
            );
        }
        // Being able to read still revives a route stopped on its source.
        if (stop.scope === "any") return;
    }

    // Back, or rights changed: only stopped routes have anything to gain.
    const stuck = (await db.routesForChat(ctx.me.id, chat.id)).filter(
        (r) => r.status !== "active" && r.status !== "paused"
    );
    if (!stuck.length) return;

    // An unblock is the only proof a private chat ever gives.
    const { revived } = await reconcileRoutes(
        ctx.api,
        ctx.me.id,
        stuck,
        chat.type === "private" ? chat.id : undefined
    );
    if (revived) {
        logger.info(`Chat ${chat.id} is back: ${revived} route(s) revived`);
    }
}
