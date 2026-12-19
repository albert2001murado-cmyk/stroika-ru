"use strict";
// Reconcile cached counters affected by the new visibility policy.
// Review documents and moderation decisions are never modified here.
const path = require("node:path");
const fs = require("node:fs");

function policies() {
  const ts = require("typescript");
  const old = require.extensions[".ts"];
  require.extensions[".ts"] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
  try { return { ...require("../src/lib/review-content-policy.ts"), ...require("../src/lib/review-ratings.ts") }; }
  finally { if (old) require.extensions[".ts"] = old; else delete require.extensions[".ts"]; }
}

async function recount(db, FieldPath, apply = false) {
  const { visibleReview, ratingFields } = policies();
  const targets = new Set();
  let cursor = "", scanned = 0, hidden = 0, changed = 0;
  for (;;) {
    let list = db.collection("reviews").orderBy(FieldPath.documentId()).limit(100);
    if (cursor) list = list.startAfter(cursor);
    const page = await list.get();
    for (const doc of page.docs) {
      cursor = doc.id;
      scanned++;
      const data = doc.data();
      if (data.moderationStatus && data.moderationStatus !== "approved" || visibleReview(data)) continue;
      hidden++;
      for (const [collection,id] of [["listings",data.listingId],["users",data.targetUserId || data.listingAuthorId]]) {
        if (typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id)) targets.add(collection+"/"+id);
      }
    }
    if (page.size < 100) break;
  }
  for (const key of targets) {
    const [collection,id] = key.split("/");
    const different = await db.runTransaction(async tx => {
      const current = await tx.get(db.doc(key));
      if (!current.exists) return false;
      const field = collection === "listings" ? "listingId" : "targetUserId";
      const items = await tx.get(db.collection("reviews").where(field,"==",id));
      const next = ratingFields(collection,items.docs.map(doc => doc.data()));
      if (Object.entries(next).every(([name,value]) => current.get(name) === value)) return false;
      if (apply) tx.update(current.ref,next);
      return true;
    });
    if (different) changed++;
  }
  return { scanned, hidden, countersToUpdate: changed, updated: apply ? changed : 0 };
}
module.exports = { recount };
if (require.main === module) {
  (async () => {
    const mode = process.argv[2] || "--check";
    if (!["--apply","--check"].includes(mode) || process.argv.length > 3) throw new Error();
    require("@next/env").loadEnvConfig(path.resolve(__dirname, ".."));
    const { getCliDatabase } = require("./postgres/cli-database.cjs");
    const { db, FieldPath } = getCliDatabase();
    if (process.env.STROVA_DATABASE_BACKEND !== "postgres") throw new Error();
    const result = await recount(db, FieldPath, mode === "--apply");
    console.log(mode === "--check" ? "REVIEW_CHECK" : "REVIEW_RECOUNT", JSON.stringify(result));
  })().catch(() => {
    console.error("REVIEW_RECOUNT_FAILED. Проверьте конфигурацию PostgreSQL и зависимости сайта. Повторный запуск безопасен.");
    process.exitCode = 1;
  });
}
