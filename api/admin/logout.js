"use strict";

const { sendJson, requireMethod } = require("../_lib/http");
const { clearCookieHeader } = require("../_lib/session");

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "POST")) return;
    sendJson(res, 200, { ok: true }, { "Set-Cookie": clearCookieHeader() });
};
