"use strict";

const { sendJson, sendError, requireMethod, readJsonBody } = require("../_lib/http");
const { isAuthenticated } = require("../_lib/session");
const { validateContent } = require("../_lib/validate");
const { publishFiles } = require("../_lib/github");

const NOT_LIVE_NOTICE =
    "A tartalom a repóba ment, de az oldal még nem frissült — ehhez a Vercel projektet a repóhoz kell kötni.";

async function triggerDeploy(hook) {
    try {
        const res = await fetch(hook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
        });
        return res.status >= 200 && res.status < 300;
    } catch (e) {
        return false;
    }
}

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "POST")) return;
    if (!isAuthenticated(req)) {
        sendError(res, 401, "unauthorized", "Bejelentkezés szükséges.");
        return;
    }

    let body;
    try {
        body = await readJsonBody(req, 450 * 1024);
    } catch (e) {
        const msg = e && e.code === "body_too_large"
            ? "A közzéteendő tartalom túl nagy (legfeljebb 200 KB fájlonként)."
            : "Hibás kérés.";
        sendError(res, 400, "invalid", msg, { field: "content" });
        return;
    }

    const checked = validateContent(body && body.content);
    if (!checked.ok) {
        sendError(res, 400, "invalid", checked.message, { field: checked.field });
        return;
    }

    const token = process.env.GITHUB_TOKEN;
    if (!token) {
        sendError(
            res,
            503,
            "not_configured",
            "A közzétételhez hiányzik a GITHUB_TOKEN beállítás. Szólj Andrásnak."
        );
        return;
    }

    let result;
    try {
        result = await publishFiles(token, checked.files);
    } catch (e) {
        console.error("admin publish failed:", e && e.status ? "HTTP " + e.status : "hiba", e && e.githubMessage ? e.githubMessage : "");
        sendError(res, 502, "publish_failed", "A közzététel nem sikerült a GitHubon. Próbáld újra.");
        return;
    }

    const hook = process.env.VERCEL_DEPLOY_HOOK;
    if (!hook) {
        sendJson(res, 200, {
            ok: true,
            live: false,
            notice: NOT_LIVE_NOTICE,
            commit: result.commit,
        });
        return;
    }

    const live = await triggerDeploy(hook);
    if (live) {
        sendJson(res, 200, { ok: true, live: true, commit: result.commit });
    } else {
        sendJson(res, 200, {
            ok: true,
            live: false,
            notice: "A tartalom a repóba ment, de a Vercel deploy indítása nem sikerült.",
            commit: result.commit,
        });
    }
};
