"use strict";

const { sendJson, requireMethod } = require("../_lib/http");
const { isAuthenticated } = require("../_lib/session");

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "GET")) return;
    sendJson(res, 200, { ok: isAuthenticated(req) });
};
