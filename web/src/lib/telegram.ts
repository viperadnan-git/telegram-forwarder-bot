/** Only the parts of the WebApp object this app uses. */
type WebApp = {
    initData: string;
    initDataUnsafe?: { user?: { id: number } };
    ready(): void;
    expand(): void;
    close(): void;
    isExpanded?: boolean;
    disableVerticalSwipes?(): void;
    // Colour keys, not hex, so they keep following the user's theme.
    setHeaderColor?(color: string): void;
    setBackgroundColor?(color: string): void;
    setBottomBarColor?(color: string): void;
    openTelegramLink?(url: string): void;
    requestChat?(requestId: string, cb?: (ok: boolean) => void): void;
    HapticFeedback?: {
        notificationOccurred(t: "error" | "success" | "warning"): void;
        impactOccurred(
            style: "light" | "medium" | "heavy" | "rigid" | "soft"
        ): void;
        selectionChanged(): void;
    };
    BackButton?: {
        show(): void;
        hide(): void;
        onClick(cb: () => void): void;
    };
};

export const webApp: WebApp | undefined = (globalThis as any).Telegram?.WebApp;

/**
 * From the launch URL, not initData. Cannot be forged: the server verifies the
 * signature against this bot_id, so a wrong value fails to authenticate.
 */
export function botId(): number {
    const fromQuery = new URLSearchParams(location.search).get("bot");
    const fromStart = new URLSearchParams(location.search).get(
        "tgWebAppStartParam"
    );
    return Number(fromQuery ?? fromStart ?? 0);
}

/** Display only — unsigned. Anything that matters is checked server-side. */
export const myId = (): number | undefined => webApp?.initDataUnsafe?.user?.id;

/**
 * Version-gated methods are present on the object whatever the client's version
 * and *throw* when called on one too old, so optional chaining is no protection.
 * Everything optional goes through here.
 */
export function safely(call: () => void) {
    try {
        call();
    } catch {
        // Older client: the feature is simply absent.
    }
}

export function init() {
    if (!webApp) return;
    const app = webApp;

    app.ready();
    app.expand();

    // A long settings list would otherwise collapse the app while scrolling.
    safely(() => app.disableVerticalSwipes?.());

    // Pages sit on the grouped-list background; the header and the area behind
    // the webview default to bg_color, which shows as a seam in most themes.
    safely(() => app.setHeaderColor?.("secondary_bg_color"));
    safely(() => app.setBackgroundColor?.("secondary_bg_color"));
    safely(() => app.setBottomBarColor?.("secondary_bg_color"));
}

export const close = () => webApp?.close();

/** Telegram's own back control, so the system gesture matches the in-app one. */
export function backButton(visible: boolean) {
    safely(() =>
        visible ? webApp?.BackButton?.show() : webApp?.BackButton?.hide()
    );
}

export const onBackButton = (cb: () => void) =>
    safely(() => webApp?.BackButton?.onClick(cb));

export const openTelegramLink = (url: string) => {
    if (webApp?.openTelegramLink) webApp.openTelegramLink(url);
    else globalThis.open(url, "_blank");
};

/** navigator.clipboard needs a gesture and a secure context; neither is certain. */
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        try {
            const el = document.createElement("textarea");
            el.value = text;
            el.setAttribute("readonly", "");
            el.style.position = "fixed";
            el.style.opacity = "0";
            document.body.appendChild(el);
            el.select();
            const ok = document.execCommand("copy");
            document.body.removeChild(el);
            return ok;
        } catch {
            return false;
        }
    }
}

/** Both events fire on a return; whichever lands first wins. Returns the
 * unsubscribe. */
export function onReturn(run: () => void) {
    const back = () => {
        if (!document.hidden) run();
    };
    addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
        removeEventListener("focus", back);
        document.removeEventListener("visibilitychange", back);
    };
}

/** `unknown`: the sheet closed but Telegram never said how — a dismissal, or a
 * pick whose callback was late. The caller must re-read, not report either. */
export type PickResult = "picked" | "cancelled" | "unsupported" | "unknown";

// A picker is open: its own return is not the user coming back to the app, and
// reloading then would race the caller's own poll.
let picking = 0;
export const isPicking = () => picking > 0;

// Telegram does not always call back when the picker closes. Focus returning
// ends the wait, after a moment in case the answer is still on its way.
const SETTLE_MS = 700;

export const requestChat = (requestId: string) =>
    new Promise<PickResult>((resolve) => {
        if (!webApp?.requestChat) return resolve("unsupported");

        picking += 1;
        let settled = false;
        let timer: ReturnType<typeof setTimeout>;
        let stop = () => {};
        const settle = (result: PickResult) => {
            if (settled) return;
            settled = true;
            picking -= 1;
            clearTimeout(timer);
            stop();
            resolve(result);
        };
        stop = onReturn(() => {
            clearTimeout(timer);
            timer = setTimeout(() => settle("unknown"), SETTLE_MS);
        });

        try {
            webApp.requestChat(requestId, (ok) =>
                settle(ok ? "picked" : "cancelled")
            );
        } catch {
            settle("unsupported");
        }
    });

export const TOO_OLD =
    "This version of Telegram cannot open the chat list. Update it, or enter the chats yourself.";
