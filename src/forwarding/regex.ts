import { RE2JS } from "re2js";

// RE2 semantics: no backtracking, so a user pattern cannot hang the event loop.
// Pure JS on purpose: the wasm builds read their binary from disk, which does
// not survive bundling.
// ponytail: unbounded map, bounded in practice by what users save.
const cache = new Map<string, ReturnType<typeof RE2JS.compile>>();

function compile(pattern: string) {
    let compiled = cache.get(pattern);
    if (!compiled) {
        compiled = RE2JS.compile(pattern);
        cache.set(pattern, compiled);
    }
    return compiled;
}

export const test = (pattern: string, text: string): boolean =>
    compile(pattern).matcher(text).find();

export type Span = { start: number; end: number };

/** Non-empty match spans, in order. Indices are UTF-16 code units. */
export function matchSpans(pattern: string, text: string): Span[] {
    const matcher = compile(pattern).matcher(text);
    const spans: Span[] = [];
    while (matcher.find()) {
        const start = matcher.start();
        const end = matcher.end();
        if (end > start) spans.push({ start, end });
    }
    return spans;
}

export type PatternCheck = { ok: true } | { ok: false; error: string };

export function isSupportedPattern(pattern: string): PatternCheck {
    try {
        RE2JS.compile(pattern);
        return { ok: true };
    } catch (err: any) {
        const raw: string = err?.message ?? String(err);
        // Callers already name the pattern.
        const message = raw.replace(/^error parsing regexp: /, "");

        if (message.includes("invalid named capture: `(?<")) {
            return {
                ok: false,
                error: "lookbehind is not supported; for a named group use (?P<name>...)"
            };
        }
        if (/^invalid escape sequence: `?\\\d/.test(message)) {
            return { ok: false, error: "backreferences are not supported" };
        }
        return { ok: false, error: message };
    }
}
