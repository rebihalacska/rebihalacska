"use strict";

const crypto = require("crypto");

// ADMIN_PASSWORD_HASH formátum: "scrypt:salt:hexhash" (kétharmados elválasztó;
// a `$` shellben kicsapódik és csonkolja). A salt tetszőleges nem üres string,
// a hash hexadecimális scrypt-kimenet (alapértelmezés 32 bájt = 64 hex karakter).
const KEYLEN = 32;
const MAX_PASSWORD_LENGTH = 1024;

function parseHashSpec(spec) {
    if (typeof spec !== "string") return null;
    const parts = spec.split(":");
    if (parts.length !== 3) return null;
    const algo = parts[0];
    const salt = parts[1];
    const hashHex = parts[2];
    if (algo !== "scrypt") return null;
    if (!salt) return null;
    if (!/^[0-9a-fA-F]+$/.test(hashHex) || hashHex.length % 2 !== 0) return null;
    const hash = Buffer.from(hashHex, "hex");
    if (hash.length < 16) return null;
    return { salt: salt, hash: hash };
}

function verifyPassword(password, spec) {
    if (typeof password !== "string") return false;
    if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return false;
    const parsed = parseHashSpec(spec);
    if (!parsed) return false;
    let derived;
    try {
        derived = crypto.scryptSync(password, parsed.salt, parsed.hash.length);
    } catch (e) {
        return false;
    }
    if (derived.length !== parsed.hash.length) return false;
    try {
        return crypto.timingSafeEqual(derived, parsed.hash);
    } catch (e) {
        return false;
    }
}

// Segédfüggvény a hash generálásához (nem az API-ban fut, kézi beállításhoz).
function makeHashSpec(password, salt) {
    const s = salt || crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(String(password), s, KEYLEN);
    return "scrypt:" + s + ":" + hash.toString("hex");
}

module.exports = { verifyPassword, parseHashSpec, makeHashSpec, KEYLEN };
