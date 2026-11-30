import type { Api } from "grammy";
import type { Message } from "grammy/types";
import type { BotContext } from "../bot";
import { AlbumBuffer, isAlbumPart } from "../forwarding/albums";
import { fanOut } from "../forwarding/forward";
import { enqueue } from "../forwarding/queue";
import logger from "../lib/logger";
import db from "../store";

async function dispatch(api: Api, botId: number, parts: Message[]) {
    const sourceChatId = parts[0].chat.id;
    const routes = await db.getRoutes(botId, sourceChatId);
    if (!routes.length) {
        // Distinguishes "no route" from "no update arrived" in the log.
        logger.debug(`No routes for ${sourceChatId}, ignoring`);
        return;
    }

    logger.info(
        `Incoming ${parts.length > 1 ? `album x${parts.length}` : "message"}: ` +
            `${sourceChatId}:${parts[0].message_id} -> ` +
            routes.map((r) => r.destChatId).join(",")
    );

    await fanOut(api, botId, routes, sourceChatId, parts);
}

// Shared by every bot here; the buffer key includes the bot id.
const albums = new AlbumBuffer();

export default async function message_handler(ctx: BotContext) {
    const message = (ctx.message ?? ctx.channelPost) as Message | undefined;
    if (!message) return;

    // The only notice of a source migrating; no delivery fails to catch it.
    if (message.migrate_to_chat_id) {
        logger.info(
            `Chat ${message.chat.id} migrated to ${message.migrate_to_chat_id}`
        );
        await db.migrateChat(message.chat.id, message.migrate_to_chat_id);
        return;
    }

    const { api } = ctx;
    const botId = ctx.me.id;
    const chatKey = `${botId}:${message.chat.id}`;

    if (isAlbumPart(message)) {
        const album = albums.add(botId, message);
        if (album)
            enqueue(chatKey, async () => dispatch(api, botId, await album));
        return;
    }

    enqueue(chatKey, () => dispatch(api, botId, [message]));
}
