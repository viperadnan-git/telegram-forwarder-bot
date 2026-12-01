export {
    defaultConfig,
    isStopped,
    MATCH_TARGETS,
    type MatchTarget,
    MEDIA_KINDS,
    type MediaKind,
    ROUTE_STATUS,
    type RouteConfig,
    type RouteEnd,
    type RouteStatus,
    type Rule,
    statusLabel,
    stuckReason,
    withDefaults
} from "$schema";

import type { RouteConfig, RouteEnd } from "$schema";

export type Replacement = RouteConfig["caption"]["replace"][number];

export type Route = {
    id: string;
    sourceChatId: number;
    destChatId: number;
    // "active" | "paused" | a stop reason.
    status: string;
    forwarded: number;
    lastForwardedAt?: string | null;
    config: Partial<RouteConfig>;
    sourceName: string;
    destName: string;
    // Why each end cannot work; set only while the route is stopped.
    sourceIssue?: string | null;
    destIssue?: string | null;
    sourceType?: string;
    destType?: string;
    updatedAt?: string;
};

export type BrokenEnd = {
    end: RouteEnd;
    chatId: number;
    name: string;
    type?: string;
    issue: string;
};

/** The ends to go and fix. Both can be broken at once. */
export const brokenEnds = (r: Route): BrokenEnd[] => [
    ...(r.sourceIssue
        ? [
              {
                  end: "source" as const,
                  chatId: r.sourceChatId,
                  name: r.sourceName || String(r.sourceChatId),
                  type: r.sourceType,
                  issue: r.sourceIssue
              }
          ]
        : []),
    ...(r.destIssue
        ? [
              {
                  end: "destination" as const,
                  chatId: r.destChatId,
                  name: r.destName || String(r.destChatId),
                  type: r.destType,
                  issue: r.destIssue
              }
          ]
        : [])
];

/** "3 minutes ago". Intl picks the unit and handles pluralisation. */
export function relativeTime(iso?: string): string {
    if (!iso) return "";
    const then = Date.parse(iso);
    if (Number.isNaN(then)) return "";

    const seconds = Math.round((then - Date.now()) / 1000);
    const units: [Intl.RelativeTimeFormatUnit, number][] = [
        ["year", 31536000],
        ["month", 2592000],
        ["week", 604800],
        ["day", 86400],
        ["hour", 3600],
        ["minute", 60]
    ];
    const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

    for (const [unit, size] of units) {
        if (Math.abs(seconds) >= size) {
            return fmt.format(Math.round(seconds / size), unit);
        }
    }
    return fmt.format(Math.round(seconds), "second");
}
