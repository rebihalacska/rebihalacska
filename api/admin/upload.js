"use strict";

// POST /api/admin/upload — a főoldal hero képének feltöltése a repóba.
// Body: { "data": "<base64>", "mime": "image/jpeg" | "image/png" | "image/webp" }
// A képet a GitHub Git Data API-val commitolja a main-re
// assets/photos/hero-<UTC timestamp>.jpg néven; a válasz {ok:true, path}.

const { sendJson, sendError, requireMethod, readJsonBody } = require("../_lib/http");
const { isAuthenticated } = require("../_lib/session");
const { publishImage, HERO_COMMIT_MESSAGE } = require("../_lib/github");

const MAX_BINARY_BYTES = 1536 * 1024; // ~1,5 MB bináris
const MAX_BODY_BYTES = 2300 * 1024; // base64 + JSON keret (~2 MB base64)
const MAX_B64_CHARS = Math.ceil(MAX_BINARY_BYTES / 3) * 4;

const MIME_TYPES = {
    "image/jpeg": true,
    "image/png": true,
    "image/webp": true,
};

const MSG_BAD_IMAGE = "Csak kép tölthető fel.";
const MSG_TOO_LARGE = "A kép túl nagy.";

function magicMatches(buf, mime) {
    if (!buf || buf.length < 12) return false;
    if (mime === "image/jpeg") {
        return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mime === "image/png") {
        return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
            buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
    }
    if (mime === "image/webp") {
        return buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP";
    }
    return false;
}

// A feltöltés validálása: mime whitelist, base64 szintaxis, méret, magic byte.
function checkUpload(body) {
    const mime = body && body.mime;
    if (typeof mime !== "string" || !Object.prototype.hasOwnProperty.call(MIME_TYPES, mime)) {
        return { ok: false, error: "invalid", message: MSG_BAD_IMAGE };
    }
    if (typeof body.data !== "string") {
        return { ok: false, error: "invalid", message: MSG_BAD_IMAGE };
    }
    let b64 = body.data.trim();
    const prefix = /^data:[^,]*;base64,/i.exec(b64);
    if (prefix) b64 = b64.slice(prefix[0].length);
    b64 = b64.replace(/\s+/g, "");
    if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
        return { ok: false, error: "invalid", message: MSG_BAD_IMAGE };
    }
    if (b64.length > MAX_B64_CHARS) {
        return { ok: false, error: "too_large", message: MSG_TOO_LARGE };
    }
    const buf = Buffer.from(b64, "base64");
    if (!buf.length) {
        return { ok: false, error: "invalid", message: MSG_BAD_IMAGE };
    }
    if (buf.length > MAX_BINARY_BYTES) {
        return { ok: false, error: "too_large", message: MSG_TOO_LARGE };
    }
    if (!magicMatches(buf, mime)) {
        return { ok: false, error: "invalid", message: MSG_BAD_IMAGE };
    }
    return { ok: true, base64: buf.toString("base64"), bytes: buf.length };
}

function pad(n, width) {
    let s = String(n);
    while (s.length < width) s = "0" + s;
    return s;
}

// UTC timestamp a fájlnévbe: hero-YYYYMMDD-HHMMSS-mmm.jpg
function heroPath(now) {
    const d = now || new Date();
    const stamp = d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2) +
        "-" + pad(d.getUTCHours(), 2) + pad(d.getUTCMinutes(), 2) + pad(d.getUTCSeconds(), 2) +
        "-" + pad(d.getUTCMilliseconds(), 3);
    return "assets/photos/hero-" + stamp + ".jpg";
}

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "POST")) return;
    if (!isAuthenticated(req)) {
        sendError(res, 401, "unauthorized", "Bejelentkezés szükséges.");
        return;
    }

    let body;
    try {
        body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (e) {
        if (e && e.code === "body_too_large") {
            sendError(res, 400, "too_large", MSG_TOO_LARGE);
        } else {
            sendError(res, 400, "invalid", MSG_BAD_IMAGE);
        }
        return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendError(res, 400, "invalid", MSG_BAD_IMAGE);
        return;
    }

    const checked = checkUpload(body);
    if (!checked.ok) {
        sendError(res, 400, checked.error, checked.message);
        return;
    }

    const token = process.env.GITHUB_TOKEN;
    if (!token) {
        sendError(
            res,
            503,
            "not_configured",
            "A képfeltöltéshez hiányzik a GITHUB_TOKEN beállítás. Szólj Andrásnak."
        );
        return;
    }

    const repoPath = heroPath();
    let result;
    try {
        result = await publishImage(token, {
            path: repoPath,
            base64: checked.base64,
            message: HERO_COMMIT_MESSAGE,
        });
    } catch (e) {
        console.error("admin upload failed:", e && e.status ? "HTTP " + e.status : "hiba", e && e.githubMessage ? e.githubMessage : "");
        sendError(res, 502, "upload_failed", "A kép feltöltése nem sikerült a GitHubon. Próbáld újra.");
        return;
    }

    sendJson(res, 200, { ok: true, path: "/" + repoPath, commit: result.commit });
};

module.exports._checkUpload = checkUpload;
module.exports._heroPath = heroPath;
module.exports._magicMatches = magicMatches;
module.exports.MAX_BINARY_BYTES = MAX_BINARY_BYTES;
