"use strict";

// In-memory kísérletszámláló (per instance): 5 kísérlet / 15 perc / IP.
// Minden próbálkozás számít (a sikeres is); a 6. már 429. A régi bejegyzéseket
// minden lejáratkor / túl sok bejegyzés esetén takarítjuk.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_ENTRIES = 5000;

const attempts = new Map();

function prune(now) {
    if (attempts.size < MAX_ENTRIES) {
        for (const [ip, entry] of attempts) {
            if (entry.resetAt <= now) attempts.delete(ip);
        }
        return;
    }
    for (const [ip, entry] of attempts) {
        if (entry.resetAt <= now) attempts.delete(ip);
    }
    if (attempts.size >= MAX_ENTRIES) {
        // legkorábban lejáró bejegyzések eldobása
        const sorted = Array.from(attempts.entries()).sort((a, b) => a[1].resetAt - b[1].resetAt);
        const drop = sorted.slice(0, Math.ceil(sorted.length / 2));
        for (const [ip] of drop) attempts.delete(ip);
    }
}

// Visszaad: { allowed, remaining, retryAfterSec }
function checkAttempt(ip, now) {
    const t = typeof now === "number" ? now : Date.now();
    prune(t);
    const key = ip || "unknown";
    let entry = attempts.get(key);
    if (!entry || entry.resetAt <= t) {
        entry = { count: 0, resetAt: t + WINDOW_MS };
        attempts.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > MAX_ATTEMPTS) {
        return {
            allowed: false,
            remaining: 0,
            retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - t) / 1000)),
        };
    }
    return { allowed: true, remaining: MAX_ATTEMPTS - entry.count, retryAfterSec: 0 };
}

function resetAttempts(ip) {
    attempts.delete(ip || "unknown");
}

function clientIp(req) {
    const xff = req && req.headers ? req.headers["x-forwarded-for"] : "";
    if (typeof xff === "string" && xff.trim()) {
        const first = xff.split(",")[0].trim();
        if (first) return first;
    }
    if (Array.isArray(xff) && xff.length) {
        const first = String(xff[0]).split(",")[0].trim();
        if (first) return first;
    }
    const sock = req && req.socket ? req.socket.remoteAddress : "";
    return sock || "unknown";
}

module.exports = { WINDOW_MS, MAX_ATTEMPTS, checkAttempt, resetAttempts, clientIp };
