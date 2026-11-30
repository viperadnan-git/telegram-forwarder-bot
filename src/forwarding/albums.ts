import type { Message } from "grammy/types";
import logger from "../lib/logger";

/**
 * Album parts arrive as separate updates sharing a media_group_id; buffering
 * lets copyMessages keep them grouped.
 *
 * ponytail: in-process only. On serverless the parts land in different
 * invocations and albums degrade to per-message copies.
 */

export const TELEGRAM_ALBUM_MAX = 10;

// Telegram sends no part count; a part later than this after the previous one
// starts a new group. Webhook delivery of large or forwarded albums can spread
// parts over seconds.
const WAIT_MS = (Number(process.env.ALBUM_WAIT_SECONDS) || 3) * 1000;

export const isAlbumPart = (msg: Message) => msg.media_group_id !== undefined;

type Pending = {
    parts: Message[];
    done: (parts: Message[]) => void;
    lastAt: number;
    maxGap: number;
    timer: ReturnType<typeof setTimeout>;
};

export class AlbumBuffer {
    private pending = new Map<string, Pending>();

    constructor(private waitMs = WAIT_MS) {}

    private key = (botId: number, msg: Message) =>
        `${botId}:${msg.chat.id}:${msg.media_group_id}`;

    /**
     * The first part of a group gets the whole group, sorted, once it is
     * complete; later parts get undefined. Lets the caller hold the album's
     * place in line from its first part.
     */
    add(botId: number, msg: Message): Promise<Message[]> | undefined {
        const key = this.key(botId, msg);
        const existing = this.pending.get(key);

        if (!existing) {
            return new Promise((done) => {
                this.pending.set(key, {
                    parts: [msg],
                    done,
                    lastAt: Date.now(),
                    maxGap: 0,
                    timer: setTimeout(() => this.flush(key), this.waitMs)
                });
            });
        }

        clearTimeout(existing.timer);
        existing.parts.push(msg);
        const now = Date.now();
        existing.maxGap = Math.max(existing.maxGap, now - existing.lastAt);
        existing.lastAt = now;
        if (existing.parts.length >= TELEGRAM_ALBUM_MAX) {
            this.flush(key);
            return;
        }
        existing.timer = setTimeout(() => this.flush(key), this.waitMs);
    }

    private flush(key: string) {
        const entry = this.pending.get(key);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(key);
        // A max gap near the wait means parts are being cut off.
        logger.debug(
            `Album x${entry.parts.length}, max gap ${entry.maxGap}ms of ${this.waitMs}ms`
        );
        // copyMessages requires strictly increasing message ids.
        entry.parts.sort((a, b) => a.message_id - b.message_id);
        entry.done(entry.parts);
    }

    get size() {
        return this.pending.size;
    }
}
