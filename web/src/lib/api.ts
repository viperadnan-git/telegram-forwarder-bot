import { botId, webApp } from "./telegram";
import type { Route, RouteConfig } from "./types";

/** Status and reason so callers can branch, not just display. */
export class ApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly reason?: string
    ) {
        super(message);
    }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`/api${path}`, {
        ...init,
        headers: {
            "content-type": "application/json",
            authorization: `tma ${webApp?.initData ?? ""}`,
            "x-bot-id": String(botId()),
            ...init.headers
        }
    });

    if (res.status === 204) return undefined as T;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new ApiError(
            body.error ?? `Request failed (${res.status})`,
            res.status,
            body.reason
        );
    }
    return body as T;
}

export type ResolvedChat = {
    chatId: number;
    title?: string;
    username?: string;
    type: string;
};

/** Ids need no round trip. Only a destination is checked for post rights. */
export const resolveChat = (input: string, role: "source" | "destination") =>
    request<ResolvedChat>("/resolve", {
        method: "POST",
        body: JSON.stringify({ input, role })
    });

export const createRoute = (sourceChatId: number, destChatId: number) =>
    request<{ route: Route }>("/routes", {
        method: "POST",
        body: JSON.stringify({ sourceChatId, destChatId })
    }).then((r) => r.route);

export type PickedChat = { chatId: number; name: string };
export type PickState = {
    source: PickedChat | null;
    dest: PickedChat | null;
    error: string | null;
};

/** Prepared buttons for WebApp.requestChat, one per chat kind. */
/** `fix`: puts the bot back into a chat with the rights this end needs. */
export const pickButtons = (role: "source" | "destination", fix = false) =>
    request<{ channel: string; group: string }>("/pick/buttons", {
        method: "POST",
        body: JSON.stringify({ role, fix })
    });

export const pickState = () => request<PickState>("/pick");

export const clearPicker = () => request<void>("/pick", { method: "DELETE" });

/** Asks the bot to send the picker into the private chat. */
export const startSetFlow = () =>
    request<void>("/flow/set", { method: "POST" });

export const listRoutes = () =>
    request<{ routes: Route[] }>("/routes").then((r) => r.routes);

/**
 * User-triggered, never automatic. Checks the route's two chats live: names,
 * and whether it can run, stopping or reviving it. Omit routeId for all.
 */
export const refreshChatNames = (routeId?: string) =>
    request<{
        updated: number;
        failed: number;
        revived: number;
        stopped: number;
        routes: Route[];
    }>("/chats/refresh", {
        method: "POST",
        body: JSON.stringify({ routeId })
    });

export const updateRoute = (
    id: string,
    patch: { config?: RouteConfig; status?: string }
) =>
    request<{ route: Route }>(`/routes/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch)
    }).then((r) => r.route);

/** Numeric user id only: Telegram cannot resolve a person by @username. */
export const handOver = (input: string) =>
    request<{ ownerId: number }>("/owner", {
        method: "POST",
        body: JSON.stringify({ input })
    }).then((r) => r.ownerId);

export type BotInfo = {
    id: number;
    username: string;
    firstName: string;
    /** Inlined by the server: the Telegram file URL carries the token. */
    photo?: string;
};

/** Set when this bot can have Telegram create the clone, token-free. */
export const cloneOptions = () =>
    request<{ newBotLink?: string }>("/clone/options");

export type ManagedState = { managed: boolean };

/** Only meaningful for bots Telegram created through the manager. */
export const managedState = () => request<ManagedState>("/managed");

export const updateManaged = (patch: { rotate?: boolean; remove?: boolean }) =>
    request<ManagedState>("/managed", {
        method: "POST",
        body: JSON.stringify(patch)
    });

/** Asks Telegram who the token belongs to, without claiming anything yet. */
export const checkClone = (token: string) =>
    request<{ bot: BotInfo }>("/clone/check", {
        method: "POST",
        body: JSON.stringify({ token })
    }).then((r) => r.bot);

export const clone = (token: string) =>
    request<{ bot: BotInfo; alreadyRunning: boolean }>("/clone", {
        method: "POST",
        body: JSON.stringify({ token })
    });

export const deleteRoute = (id: string) =>
    request<void>(`/routes/${id}`, { method: "DELETE" });
