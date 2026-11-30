import { describe, expect, test } from "bun:test";
import type { Message } from "grammy/types";
import {
    AlbumBuffer,
    isAlbumPart,
    TELEGRAM_ALBUM_MAX
} from "../src/forwarding/albums";

const part = (id: number, group?: string, chat = -100) =>
    ({
        message_id: id,
        date: 0,
        chat: { id: chat, type: "channel", title: "src" },
        media_group_id: group,
        photo: []
    }) as unknown as Message;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("isAlbumPart", () => {
    test("true only when media_group_id is present", () => {
        expect(isAlbumPart(part(1, "g1"))).toBe(true);
        expect(isAlbumPart(part(1))).toBe(false);
    });
});

describe("AlbumBuffer", () => {
    test("groups parts and resolves the first part once after the wait", async () => {
        const buf = new AlbumBuffer(30);

        const album = buf.add(1, part(10, "g1"));
        expect(buf.add(1, part(11, "g1"))).toBeUndefined();
        expect(buf.add(1, part(12, "g1"))).toBeUndefined();
        expect(album).toBeDefined();

        const parts = await album;
        expect(parts?.map((p) => p.message_id)).toEqual([10, 11, 12]);
        expect(buf.size).toBe(0);
    });

    test("resolves in strictly increasing message id order", async () => {
        const buf = new AlbumBuffer(20);

        // Updates can arrive out of order; copyMessages requires them sorted.
        const album = buf.add(1, part(12, "g1"));
        buf.add(1, part(10, "g1"));
        buf.add(1, part(11, "g1"));

        expect((await album)?.map((p) => p.message_id)).toEqual([10, 11, 12]);
    });

    test("the timer resets while parts keep arriving", async () => {
        const buf = new AlbumBuffer(40);
        let parts: Message[] | undefined;

        buf.add(1, part(1, "g1"))?.then((p) => (parts = p));
        await sleep(25);
        buf.add(1, part(2, "g1"));
        await sleep(25);
        expect(parts).toBeUndefined(); // would have fired without the reset

        await sleep(40);
        expect(parts).toHaveLength(2);
    });

    test("resolves immediately at the Telegram album maximum", async () => {
        const buf = new AlbumBuffer(5000);

        const album = buf.add(1, part(0, "g1"));
        for (let i = 1; i < TELEGRAM_ALBUM_MAX; i++) buf.add(1, part(i, "g1"));
        expect(buf.size).toBe(0);
        expect(await album).toHaveLength(TELEGRAM_ALBUM_MAX);
    });

    test("separate groups, chats and bots do not mix", async () => {
        const buf = new AlbumBuffer(20);

        const albums = [
            buf.add(1, part(1, "g1")),
            buf.add(1, part(2, "g2")),
            buf.add(1, part(3, "g1", -200)),
            buf.add(2, part(4, "g1"))
        ];
        expect(buf.size).toBe(4);

        const groups = await Promise.all(albums);
        expect(groups.every((g) => g?.length === 1)).toBe(true);
    });
});
