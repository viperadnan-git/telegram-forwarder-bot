import logger from "../lib/logger";

/**
 * Telegram holds a chat's next update until this one is answered, so a slow
 * forward (429 backoff, many routes) would stall the chat's album parts behind
 * it. Answering at once and running jobs per chat in order avoids that.
 *
 * ponytail: in-process; a crash loses queued forwards, as Telegram has already
 * been answered. Persist the queue if that ever matters.
 */
const queues = new Map<string, Promise<void>>();

export function enqueue(key: string, job: () => Promise<void>) {
    const next = (queues.get(key) ?? Promise.resolve())
        .then(job)
        .catch((err) => {
            logger.error(`Dispatch failed: ${err.message}`);
        });
    queues.set(key, next);
    next.then(() => {
        if (queues.get(key) === next) queues.delete(key);
    });
    return next;
}
