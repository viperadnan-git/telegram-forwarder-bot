import { botId } from "./telegram";
import type { Route } from "./types";

/**
 * The last route list, painted at launch while the server is asked again.
 * Per bot: one origin serves every bot here. Bump the version when Route's
 * shape changes, or an old copy is read as the new one.
 *
 * localStorage throws in a private window, so every access is guarded.
 */
const KEY = `echo:routes:1:${botId()}`;

function read(): Route[] | null {
    try {
        const held = JSON.parse(localStorage.getItem(KEY) ?? "null");
        return Array.isArray(held) ? held : null;
    } catch {
        return null;
    }
}

export const cached = botId() ? read() : null;

export function remember(routes: Route[]) {
    try {
        localStorage.setItem(KEY, JSON.stringify(routes));
    } catch {}
}

export function forget() {
    try {
        localStorage.removeItem(KEY);
    } catch {}
}
