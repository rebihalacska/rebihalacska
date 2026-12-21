"use strict";

const { sendJson, sendError, requireMethod } = require("../_lib/http");
const { isAuthenticated } = require("../_lib/session");

// A content JSON-ok statikus require-ral kerülnek a függvény bundle-jébe,
// így a Vercel Node runtime-ban is elérhetők (nem kell külön includeFiles).
const altalanos = require("../../content/altalanos.json");
const projektek = require("../../content/projektek.json");
const elerhetoseg = require("../../content/elerhetoseg.json");
const felvetelek = require("../../content/felvetelek.json");
const eletrajz = require("../../content/eletrajz.json");
const koncertek = require("../../concerts.json");
const theme = require("../../content/theme.json");

module.exports = async function handler(req, res) {
    if (!requireMethod(req, res, "GET")) return;
    if (!isAuthenticated(req)) {
        sendError(res, 401, "unauthorized", "Bejelentkezés szükséges.");
        return;
    }
    sendJson(res, 200, { altalanos, projektek, elerhetoseg, felvetelek, eletrajz, koncertek, theme });
};
