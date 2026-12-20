"use strict";

const { sendJson, sendError, requireMethod, readJsonBody } = require("../_lib/http");
const { verifyPassword } = require("../_lib/password");
const { signSession, cookieHeader } = require("../_lib/session");
const { checkAttempt, clientIp } = require("../_lib/rate-limit");

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "POST")) return;

    const hashSpec = process.env.ADMIN_PASSWORD_HASH;
    const secret = process.env.ADMIN_SESSION_SECRET;
    if (!hashSpec || !secret) {
        sendError(res, 503, "not_configured", "Az admin belépés még nincs beállítva.");
        return;
    }

    const ip = clientIp(req);
    const rl = checkAttempt(ip);
    if (!rl.allowed) {
        sendError(
            res,
            429,
            "too_many_attempts",
            "Túl sok próbálkozás. Próbáld újra 15 perc múlva.",
            { "Retry-After": String(rl.retryAfterSec) }
        );
        return;
    }

    let body;
    try {
        body = await readJsonBody(req, 8 * 1024);
    } catch (e) {
        sendError(res, 401, "invalid", "Hibás jelszó.");
        return;
    }

    const password = body && typeof body === "object" ? body.password : undefined;
    if (typeof password !== "string" || !verifyPassword(password, hashSpec)) {
        sendError(res, 401, "invalid", "Hibás jelszó.");
        return;
    }

    const token = signSession(secret);
    sendJson(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(token) });
};
