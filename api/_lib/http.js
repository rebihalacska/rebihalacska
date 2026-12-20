"use strict";

// Közös HTTP segédek a Vercel Functions-höz (Node runtime, külső dependency nélkül).

function setJsonHeaders(res, extra) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (extra) {
        for (const key of Object.keys(extra)) res.setHeader(key, extra[key]);
    }
}

function sendJson(res, status, body, extraHeaders) {
    if (res.writableEnded) return;
    setJsonHeaders(res, extraHeaders);
    res.statusCode = status;
    res.end(JSON.stringify(body));
}

function sendError(res, status, error, message, extra) {
    const body = { error: error, message: message || "Hiba történt." };
    if (extra) {
        for (const key of Object.keys(extra)) body[key] = extra[key];
    }
    sendJson(res, status, body);
}

function requireMethod(req, res, method) {
    const actual = (req.method || "GET").toUpperCase();
    if (actual === method) return true;
    res.setHeader("Allow", method);
    sendError(res, 405, "method_not_allowed", "Nem engedélyezett kérés.");
    return false;
}

// A JSON body-t a Vercel (előre parse-olt req.body) és a nyers stream esetén is
// kezeli. A méretlimit a stream olvasásakor is érvényes.
async function readJsonBody(req, limitBytes) {
    const limit = limitBytes || 260 * 1024;
    if (req.body !== undefined && req.body !== null) {
        let raw;
        if (Buffer.isBuffer(req.body)) raw = req.body.toString("utf8");
        else if (typeof req.body === "string") raw = req.body;
        else return req.body; // már objektum
        if (Buffer.byteLength(raw, "utf8") > limit) {
            const err = new Error("body_too_large");
            err.code = "body_too_large";
            throw err;
        }
        return JSON.parse(raw);
    }
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let done = false;
        const fail = (code) => {
            if (done) return;
            done = true;
            const err = new Error(code);
            err.code = code;
            reject(err);
        };
        req.on("data", (chunk) => {
            if (done) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += buf.length;
            if (size > limit) {
                fail("body_too_large");
                try { req.destroy(); } catch (e) { /* ignore */ }
                return;
            }
            chunks.push(buf);
        });
        req.on("end", () => {
            if (done) return;
            done = true;
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (e) {
                fail("invalid_json");
            }
        });
        req.on("error", () => fail("invalid_json"));
    });
}

module.exports = { sendJson, sendError, requireMethod, readJsonBody };
