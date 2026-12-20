"use strict";

const crypto = require("crypto");

const COOKIE_NAME = "rebi_admin";
const SESSION_VERSION = 1;
const SESSION_DAYS = 400;
const SESSION_MAX_AGE = SESSION_DAYS * 86400; // 34560000 mp

function b64url(buf) {
    return Buffer.from(buf).toString("base64url");
}

// token = base64url(payload) + "." + base64url(HMAC-SHA256(payload))
function signSession(secret, nowSeconds) {
    const now = typeof nowSeconds === "number" ? nowSeconds : Math.floor(Date.now() / 1000);
    const payload = b64url(JSON.stringify({ v: SESSION_VERSION, exp: now + SESSION_MAX_AGE }));
    const sig = b64url(crypto.createHmac("sha256", secret).update(payload).digest());
    return payload + "." + sig;
}

function verifySession(token, secret, nowSeconds) {
    if (typeof token !== "string" || !token || typeof secret !== "string" || !secret) return false;
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const payloadPart = parts[0];
    const sigPart = parts[1];
    if (!payloadPart || !sigPart) return false;
    const expected = b64url(crypto.createHmac("sha256", secret).update(payloadPart).digest());
    const a = Buffer.from(sigPart, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    let ok = false;
    try { ok = crypto.timingSafeEqual(a, b); } catch (e) { ok = false; }
    if (!ok) return false;
    let payload;
    try {
        payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    } catch (e) {
        return false;
    }
    if (!payload || typeof payload !== "object") return false;
    if (payload.v !== SESSION_VERSION) return false;
    if (typeof payload.exp !== "number" || !isFinite(payload.exp)) return false;
    const now = typeof nowSeconds === "number" ? nowSeconds : Math.floor(Date.now() / 1000);
    return payload.exp > now;
}

function parseCookies(req) {
    const out = {};
    const raw = req && req.headers ? req.headers.cookie : "";
    if (typeof raw !== "string" || !raw) return out;
    raw.split(";").forEach((pair) => {
        const idx = pair.indexOf("=");
        if (idx < 0) return;
        const name = pair.slice(0, idx).trim();
        let value = pair.slice(idx + 1).trim();
        try { value = decodeURIComponent(value); } catch (e) { /* nyers érték */ }
        if (name && !(name in out)) out[name] = value;
    });
    return out;
}

function sessionSecret() {
    const s = process.env.ADMIN_SESSION_SECRET;
    return typeof s === "string" && s ? s : "";
}

function isAuthenticated(req) {
    const secret = sessionSecret();
    if (!secret) return false;
    const token = parseCookies(req)[COOKIE_NAME];
    return verifySession(token, secret);
}

function cookieHeader(token) {
    return COOKIE_NAME + "=" + token + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + SESSION_MAX_AGE;
}

function clearCookieHeader() {
    return COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
}

module.exports = {
    COOKIE_NAME,
    SESSION_MAX_AGE,
    signSession,
    verifySession,
    parseCookies,
    sessionSecret,
    isAuthenticated,
    cookieHeader,
    clearCookieHeader,
};
