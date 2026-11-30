import { expect, test } from "bun:test";
import { enqueue } from "../src/forwarding/queue";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("runs one key in order, other keys alongside, past failures", async () => {
    const log: string[] = [];
    const job =
        (name: string, ms: number, fail = false) =>
        async () => {
            await sleep(ms);
            log.push(name);
            if (fail) throw new Error(name);
        };

    // An album holding its place: queued first, resolved later.
    let release!: () => void;
    const album = new Promise<void>((r) => (release = r));

    const a = enqueue("chat-a", async () => {
        await album;
        log.push("a1-album");
    });
    enqueue("chat-a", job("a2", 0, true));
    const a3 = enqueue("chat-a", job("a3", 0));
    const b = enqueue("chat-b", job("b1", 10));

    await b;
    expect(log).toEqual(["b1"]); // chat-a waits on its album, chat-b does not

    release();
    await Promise.all([a, a3]);
    expect(log).toEqual(["b1", "a1-album", "a2", "a3"]);
});
