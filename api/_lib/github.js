"use strict";

// GitHub Git Data API: blobs -> tree -> commit -> ref update (nem force).
// Repo: rebihalacska/rebihalacska, branch: main.

const REPO = "rebihalacska/rebihalacska";
const BRANCH = "main";
const COMMIT_MESSAGE = "Tartalom: admin felületről közzétéve";
const HERO_COMMIT_MESSAGE = "Fő kép cseréje — admin";
const PROJECT_COMMIT_MESSAGE = "Projekt kép feltöltése — admin";
const API = "https://api.github.com";

function headers(token) {
    return {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "rebi-site-admin",
    };
}

async function gh(token, path, options) {
    const opts = options || {};
    const init = { method: opts.method || "GET", headers: headers(token) };
    if (opts.body !== undefined) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(API + path, init);
    const raw = await res.text();
    let data = null;
    if (raw) {
        try { data = JSON.parse(raw); } catch (e) { data = null; }
    }
    if (!res.ok) {
        const err = new Error("GitHub API hiba (" + res.status + ")");
        err.status = res.status;
        err.githubMessage = data && typeof data.message === "string" ? data.message : "";
        throw err;
    }
    return data;
}

// entries: [{path, base64}] — a blobokat base64-ként tölti fel, egy tree-be
// teszi, commitolja a main-re és a ref-et nem-force módon lépteti.
async function commitBlobs(token, entries, message) {
    const repoPath = "/repos/" + REPO;
    const ref = await gh(token, repoPath + "/git/ref/heads/" + BRANCH);
    if (!ref || !ref.object || typeof ref.object.sha !== "string") {
        throw new Error("A GitHub ref nem található.");
    }
    const headSha = ref.object.sha;
    const parentCommit = await gh(token, repoPath + "/git/commits/" + headSha);
    if (!parentCommit || !parentCommit.tree || typeof parentCommit.tree.sha !== "string") {
        throw new Error("A GitHub commit nem található.");
    }
    const baseTree = parentCommit.tree.sha;

    const tree = [];
    for (const entry of entries) {
        const blob = await gh(token, repoPath + "/git/blobs", {
            method: "POST",
            body: {
                content: entry.base64,
                encoding: "base64",
            },
        });
        if (!blob || typeof blob.sha !== "string") throw new Error("A GitHub blob válasz érvénytelen.");
        tree.push({ path: entry.path, mode: "100644", type: "blob", sha: blob.sha });
    }

    const newTree = await gh(token, repoPath + "/git/trees", {
        method: "POST",
        body: { base_tree: baseTree, tree: tree },
    });
    if (!newTree || typeof newTree.sha !== "string") throw new Error("A GitHub tree válasz érvénytelen.");

    const newCommit = await gh(token, repoPath + "/git/commits", {
        method: "POST",
        body: { message: message || COMMIT_MESSAGE, tree: newTree.sha, parents: [headSha] },
    });
    if (!newCommit || typeof newCommit.sha !== "string") throw new Error("A GitHub commit válasz érvénytelen.");

    await gh(token, repoPath + "/git/refs/heads/" + BRANCH, {
        method: "PATCH",
        body: { sha: newCommit.sha, force: false },
    });

    return { commit: newCommit.sha };
}

// files: [{path, text}] -> {commit: sha}
async function publishFiles(token, files) {
    const entries = files.map(function (file) {
        return { path: file.path, base64: Buffer.from(file.text, "utf8").toString("base64") };
    });
    return commitBlobs(token, entries, COMMIT_MESSAGE);
}

// file: {path, base64, message?} -> {commit: sha} — bináris (kép) feltöltés.
async function publishImage(token, file) {
    return commitBlobs(
        token,
        [{ path: file.path, base64: file.base64 }],
        file.message || HERO_COMMIT_MESSAGE
    );
}

module.exports = {
    REPO, BRANCH, COMMIT_MESSAGE, HERO_COMMIT_MESSAGE, PROJECT_COMMIT_MESSAGE,
    publishFiles, publishImage
};
