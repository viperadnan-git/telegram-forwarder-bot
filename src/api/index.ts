import express, {
    type NextFunction,
    type Request,
    type Response,
    type Router
} from "express";
import { getBotById, newBotLinkFor } from "../bot";
import { claimBot, describeBot } from "../clone";
import { validateConfig } from "../config";
import {
    type Check,
    checkChat,
    checkEnds,
    reconcileRoutes
} from "../forwarding/health";
import {
    clearPicks,
    preparePicker,
    readPicks,
    sourceKeyboard
} from "../handlers/pick";
import logger from "../lib/logger";
import { chatTitle, resolveChat, resolveUser } from "../lib/utils";
import { applyManaged, managedState } from "../managed";
import {
    type ChatIssue,
    checkLabel,
    type RouteStatus,
    stuckReason
} from "../schema";
import db from "../store";
import { verifyInitData } from "./auth";

type AuthedRequest = Request & { botId: number; userId: number };

// initData is minted once per app launch and never refreshed, so this bounds a
// whole session: too short and a long edit fails on save.
const MAX_INITDATA_AGE_SECONDS =
    Number(process.env.INITDATA_MAX_AGE_SECONDS) || 86_400;

/**
 * A valid signature proves identity, not ownership. They are separate steps
 * because cloning is offered to people who are explicitly not the owner.
 */
function identify(req: Request, res: Response, next: NextFunction) {
    const header = req.get("authorization") ?? "";
    const initData = header.startsWith("tma ") ? header.slice(4) : "";
    const botId = Number(req.get("x-bot-id"));

    if (!initData) {
        res.status(401).json({ error: "missing initData" });
        return;
    }

    const result = verifyInitData(initData, botId, {
        maxAgeSeconds: MAX_INITDATA_AGE_SECONDS
    });
    if (!result.ok) {
        logger.debug(`Mini App auth rejected: ${result.error}`);
        res.status(401).json({ error: result.error });
        return;
    }

    (req as AuthedRequest).botId = botId;
    (req as AuthedRequest).userId = result.user.id;
    next();
}

async function requireOwner(req: Request, res: Response, next: NextFunction) {
    const { botId, userId } = req as AuthedRequest;
    const owner = await db.getOwner(botId);

    if (owner === undefined) {
        res.status(403).json({
            reason: "unclaimed",
            error: "This bot has no owner yet"
        });
        return;
    }
    if (owner !== userId) {
        res.status(403).json({
            reason: "not_owner",
            error: "This bot belongs to someone else"
        });
        return;
    }
    next();
}

/** Express 5 types params as string | string[]; ours are always single. */
export const param = (value: string | string[] | undefined): string =>
    Array.isArray(value) ? (value[0] ?? "") : (value ?? "");

const asHandler =
    (fn: (req: AuthedRequest, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) =>
        fn(req as AuthedRequest, res).catch(next);

export function createApiRouter(): Router {
    const router = express.Router();
    // Body parsing is global in index.ts; a second parser here would no-op.
    router.use(identify);

    // Cloning is the one thing a non-owner may do, so it is mounted above the
    // ownership gate. Everything below this point is owner-only.
    // Whether Telegram can create the new bot, or a token must be pasted.
    router.get(
        "/clone/options",
        asHandler(async (req, res) => {
            res.json({ newBotLink: await newBotLinkFor(req.botId) });
        })
    );

    router.post(
        "/clone/check",
        asHandler(async (req, res) => {
            const info = await describeBot(String(req.body?.token ?? ""));
            if (!info.ok) {
                res.status(400).json({ error: info.error });
                return;
            }
            res.json({ bot: info.bot });
        })
    );

    router.post(
        "/clone",
        asHandler(async (req, res) => {
            const token = String(req.body?.token ?? "");
            const result = await claimBot(token, req.userId);
            if (!result.ok) {
                res.status(400).json({ error: result.error });
                return;
            }
            res.json({
                bot: result.bot,
                alreadyRunning: result.alreadyRunning
            });
        })
    );

    router.use((req, res, next) => {
        requireOwner(req, res, next).catch(next);
    });

    // Only bots Telegram created for us: the manager holds these controls.
    router.get(
        "/managed",
        asHandler(async (req, res) => {
            res.json(await managedState(req.botId));
        })
    );

    router.post(
        "/managed",
        asHandler(async (req, res) => {
            const result = await applyManaged(req.botId, req.userId, {
                rotate: req.body?.rotate === true,
                remove: req.body?.remove === true
            });
            if (!result.ok) {
                res.status(502).json({ error: result.error });
                return;
            }
            res.json(result.state);
        })
    );

    router.get(
        "/routes",
        asHandler(async (req, res) => {
            res.json({ routes: await db.listRoutes(req.botId) });
        })
    );

    // One-way from here: only the new owner can hand it back.
    router.post(
        "/owner",
        asHandler(async (req, res) => {
            const bot = getBotById(req.botId);
            if (!bot) {
                res.status(503).json({
                    error: "Send a message to the bot, then try again."
                });
                return;
            }

            const result = await resolveUser(
                bot.api,
                String(req.body?.input ?? "")
            );
            if (!result.ok) {
                res.status(400).json({ error: result.error });
                return;
            }
            if (result.chat.id === req.userId) {
                res.status(400).json({ error: "You already own this bot" });
                return;
            }

            await db.setOwner(req.botId, result.chat.id);
            res.json({ ownerId: result.chat.id });
        })
    );

    // Telegram's chat list, opened inside the app with WebApp.requestChat.
    // The pick reaches the bot as chat_shared; the app reads it back here.
    router.post(
        "/pick/buttons",
        asHandler(async (req, res) => {
            const bot = getBotById(req.botId);
            if (!bot) {
                res.status(503).json({
                    error: "Send a message to the bot, then try again."
                });
                return;
            }
            const role = req.body?.role === "source" ? "source" : "destination";
            try {
                res.json(
                    await preparePicker(
                        bot.api,
                        req.botId,
                        req.userId,
                        role,
                        req.body?.fix === true
                    )
                );
            } catch (err: any) {
                const why = err.description ?? err.message ?? "unknown error";
                logger.warn(`Could not prepare the picker: ${why}`);
                res.status(502).json({
                    error: `Telegram would not open the chat list: ${why}`
                });
            }
        })
    );

    router.get(
        "/pick",
        asHandler(async (req, res) => {
            res.json(readPicks(req.botId, req.userId));
        })
    );

    router.delete(
        "/pick",
        asHandler(async (req, res) => {
            clearPicks(req.botId, req.userId);
            res.status(204).end();
        })
    );

    // The picker only exists as a reply keyboard, which a Mini App cannot show,
    // so the server sends it into the private chat and the app closes itself.
    router.post(
        "/flow/set",
        asHandler(async (req, res) => {
            const bot = getBotById(req.botId);
            if (!bot) {
                res.status(503).json({
                    error: "Send a message to the bot, then try again."
                });
                return;
            }

            try {
                await bot.api.sendMessage(
                    req.userId,
                    "<b>Step 1 of 2</b> — choose the chat to forward <b>from</b>.",
                    { parse_mode: "HTML", reply_markup: sourceKeyboard() }
                );
            } catch (err: any) {
                const why = err.description ?? err.message ?? "unknown error";
                logger.warn(
                    `Could not open the picker for ${req.userId}: ${why}`
                );
                res.status(502).json({
                    error: `Telegram would not let me message you: ${why}`
                });
                return;
            }
            res.status(204).end();
        })
    );

    // User-triggered; reading the list never calls Telegram.
    router.post(
        "/chats/refresh",
        asHandler(async (req, res) => {
            const bot = getBotById(req.botId);
            if (!bot) {
                res.status(503).json({
                    error: "Send a message to the bot, then try again."
                });
                return;
            }

            // One route: a chat's answer stops or revives only that route, and
            // the rest are checked when they are looked at.
            const route = await db.getRoute(
                req.botId,
                String(req.body?.routeId ?? "")
            );
            if (!route) {
                res.status(404).json({
                    error: "That forward no longer exists"
                });
                return;
            }
            const routes = [route];

            const { revived, stopped, checks } = await reconcileRoutes(
                bot.api,
                req.botId,
                routes
            );

            // A failed check still carries the chat when getChat answered.
            const seen = new Map(
                checks.flatMap((c) => (c.chat ? [[c.chat.id, c.chat]] : []))
            );
            for (const chat of seen.values()) {
                await db.saveChat({
                    chatId: chat.id,
                    title: chatTitle(chat),
                    username: chat.username,
                    type: chat.type
                });
            }
            const asked = new Set(
                routes.flatMap((r) => [r.sourceChatId, r.destChatId])
            );
            const updated = seen.size;
            const failed = Math.max(0, asked.size - updated);
            if (failed) logger.debug(`Refresh: ${failed} chat(s) unreachable`);

            res.json({
                updated,
                failed,
                revived,
                stopped,
                routes: await db.listRoutes(req.botId)
            });
        })
    );

    // Secondary to the picker. Stores the name too, so creating the route
    // afterwards needs no second lookup.
    router.post(
        "/resolve",
        asHandler(async (req, res) => {
            const bot = getBotById(req.botId);
            if (!bot) {
                res.status(503).json({
                    error: "Send a message to the bot, then try again."
                });
                return;
            }

            const result = await resolveChat(
                bot.api,
                String(req.body?.input ?? "")
            );
            if (!result.ok) {
                res.status(400).json({ error: result.error });
                return;
            }

            const chat = result.chat;
            // Same gate the picker uses; the end decides what counts.
            const role = req.body?.role === "source" ? "source" : "destination";
            const check = await checkChat(bot.api, req.botId, chat, role);
            if (!check.ok) {
                res.status(400).json({ error: checkLabel(check.reason) });
                return;
            }

            const title = chatTitle(chat);
            const username = chat.username;
            await db.saveChat({
                chatId: chat.id,
                title,
                username,
                type: chat.type
            });

            res.json({ chatId: chat.id, title, username, type: chat.type });
        })
    );

    router.post(
        "/routes",
        asHandler(async (req, res) => {
            const sourceChatId = Number(req.body?.sourceChatId);
            const destChatId = Number(req.body?.destChatId);

            if (
                !Number.isSafeInteger(sourceChatId) ||
                !Number.isSafeInteger(destChatId)
            ) {
                res.status(400).json({
                    error: "Both chats must be resolved before adding"
                });
                return;
            }
            if (sourceChatId === destChatId) {
                res.status(400).json({
                    error: "A chat cannot forward to itself"
                });
                return;
            }

            const result = await db.createRoute(
                req.botId,
                sourceChatId,
                destChatId
            );
            if (!result.ok) {
                const duplicate = result.reason === "duplicate";
                res.status(duplicate ? 409 : 400).json({
                    error: duplicate
                        ? "That forward already exists"
                        : "Both chats must be resolved before adding"
                });
                return;
            }
            res.status(201).json({ route: result.route });
        })
    );

    router.patch(
        "/routes/:id",
        asHandler(async (req, res) => {
            const patch: { config?: any; status?: RouteStatus } = {};

            if (req.body?.config !== undefined) {
                const result = validateConfig(req.body.config);
                if (!result.ok) {
                    res.status(400).json({ error: result.error });
                    return;
                }
                patch.config = result.config;
            }
            // A stop reason is the server's to write, not the client's.
            if (
                req.body?.status === "active" ||
                req.body?.status === "paused"
            ) {
                patch.status = req.body.status;
            }
            if (Object.keys(patch).length === 0) {
                res.status(400).json({ error: "Nothing to update" });
                return;
            }

            const existing =
                patch.status === "active"
                    ? await db.getRoute(req.botId, param(req.params.id))
                    : undefined;

            // Only on the transition: every save carries a status, and
            // re-checking a live route costs four Telegram calls.
            if (existing && existing.status !== "active") {
                const bot = getBotById(req.botId);
                if (!bot) {
                    res.status(503).json({
                        error: "Send a message to the bot, then try again."
                    });
                    return;
                }
                const { source, dest } = await checkEnds(
                    bot.api,
                    req.botId,
                    existing
                );
                const ends = [
                    ["source", source, existing.sourceName],
                    ["destination", dest, existing.destName]
                ] as const;
                if (ends.some(([, c]) => !c.ok && c.reason === "unavailable")) {
                    res.status(503).json({ error: checkLabel("unavailable") });
                    return;
                }
                const broken = ends.filter(([, c]) => !c.ok);
                if (broken.length) {
                    // What was just learned is the truth, whatever was asked.
                    const issue = (c: Check) =>
                        c.ok ? null : (c.reason as ChatIssue);
                    const destIssue = issue(dest);
                    const sourceIssue = issue(source);
                    await db.setHealth(req.botId, existing.id, {
                        status: (destIssue ?? sourceIssue)!,
                        sourceIssue,
                        destIssue
                    });
                    res.status(409).json({
                        error: stuckReason(
                            broken.map(([end, , name]) => ({ end, name }))
                        )
                    });
                    return;
                }
            }

            const route = await db.updateRoute(
                req.botId,
                param(req.params.id),
                patch
            );
            if (!route) {
                res.status(404).json({
                    error: "That forward no longer exists"
                });
                return;
            }
            res.json({ route });
        })
    );

    router.delete(
        "/routes/:id",
        asHandler(async (req, res) => {
            const deleted = await db.deleteRoute(
                req.botId,
                param(req.params.id)
            );
            res.status(deleted ? 204 : 404).end();
        })
    );

    return router;
}
