import { describe, expect, test } from "bun:test";
import {
    cancelPicker,
    clearPicks,
    preparePicker,
    readPicks,
    recordAppPick,
    startPicker
} from "../src/handlers/pick";

const ctx = (botId: number, userId: number) =>
    ({
        me: { id: botId },
        from: { id: userId },
        reply: async () => {}
    }) as any;

describe("cancelPicker", () => {
    test("cancels a flow that has not reached the first pick yet", async () => {
        await startPicker(ctx(1, 100));
        expect(cancelPicker(1, 100)).toBe(true);
    });

    test("reports nothing to cancel when no flow was started", () => {
        expect(cancelPicker(1, 101)).toBe(false);
    });

    test("does not cancel twice", async () => {
        await startPicker(ctx(1, 102));
        expect(cancelPicker(1, 102)).toBe(true);
        expect(cancelPicker(1, 102)).toBe(false);
    });

    test("is scoped to one user of one bot", async () => {
        await startPicker(ctx(1, 103));
        expect(cancelPicker(2, 103)).toBe(false);
        expect(cancelPicker(1, 104)).toBe(false);
        expect(cancelPicker(1, 103)).toBe(true);
    });
});

describe("app picker", () => {
    const fakeApi = (ids: string[] = ["c", "g"]) => {
        let n = 0;
        return {
            savePreparedKeyboardButton: async () => ({ id: ids[n++] }),
            getChat: async () => {
                throw { description: "Bad Request: chat not found" };
            }
        } as any;
    };

    test("prepares one button per chat kind", async () => {
        const buttons = await preparePicker(fakeApi(), 7, 1, "source");
        expect(buttons).toEqual({ channel: "c", group: "g" });
    });

    test("a chat that fails its check records why, not the chat", async () => {
        await recordAppPick(fakeApi(), 7, 2, {
            request_id: 13,
            chat_id: -100123,
            title: "News"
        });
        const picks = readPicks(7, 2);
        expect(picks.dest).toBeNull();
        expect(picks.error).toStartWith("News will not work:");
    });

    test("preparing an end clears the last error", async () => {
        await recordAppPick(fakeApi(), 7, 3, { request_id: 11, chat_id: -1 });
        expect(readPicks(7, 3).error).not.toBeNull();
        await preparePicker(fakeApi(), 7, 3, "source");
        expect(readPicks(7, 3).error).toBeNull();
    });

    test("is scoped to one user of one bot, and clears", async () => {
        await recordAppPick(fakeApi(), 7, 4, { request_id: 11, chat_id: -1 });
        expect(readPicks(8, 4).error).toBeNull();
        expect(readPicks(7, 5).error).toBeNull();
        expect(clearPicks(7, 4)).toBe(true);
        expect(readPicks(7, 4).error).toBeNull();
    });
});
