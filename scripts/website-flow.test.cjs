// Run with node --test scripts/website-flow.test.cjs, isolated from live accounts and storage.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");

const src = path.resolve(__dirname, "../src");
const sql = new PGlite();
let db;
const auth = {
  async getUserByPhoneNumber() {
    throw Object.assign(new Error("fixture"), { code: "auth/user-not-found" });
  },
};
const load = Module._load;
Module._load = function (specifier, parent, main) {
  if (parent?.filename.startsWith(src + path.sep)) {
    if (specifier === "./firebase-admin" || specifier === "@/lib/firebase-admin")
      return { getAdminAuth: () => auth, getAdminDb: () => db };
    if (specifier === "server-only") return {};
  }
  return load.call(this, specifier.startsWith("@/") ? path.join(src, specifier.slice(2)) : specifier, parent, main);
};
require.extensions[".ts"] = (mod, file) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file,
  );

const { PostgresFirestore } = require("../src/lib/database/postgres");
const { saveIndividualProfile } = require("../src/lib/individual-registration-server");
const { contactPhone, checkRegistrationEmail } = require("../src/lib/unique-phone-server");
const { cityOptions, suggestCities, matchesCity } = require("../src/data/cityDirectory");
const { cityError } = require("../src/lib/contact-validation");
const { emptyCatalogPath, getDefaultCatalogPath, getCatalogFormCategories } = require("../src/data/catalogForm");
const { FREE_CATALOGS } = require("../src/lib/free-placement");
const { publicationCatalogPath } = require("../src/lib/publication-slot-server");
const { activateFreeCatalog, getFreePlacement } = require("../src/lib/free-placement-server");
const { placementAuthLink, authDestination, placementPath } = require("../src/lib/placement-navigation");
const { publicationSearchRelevanceScore, rankedPublications } = require("../src/lib/searchKeywords");
const { isPublicationApproved } = require("../src/lib/moderation");
const { createPublication } = require("../src/lib/publication-create-server");
const { optionalNumber, publicationIssues } = require("../src/lib/publication-validation");
const read = async (path) => (await db.doc(path).get()).data();
const identity = { uid: "web-user", email: "fixture@example.test" };
const contact = { phone: "+79000000011", city: "Нижний Новгород", displayName: "Антон Кузнецов" };
const listing = {
  ...getDefaultCatalogPath("services"),
  city: "Казань",
  title: "Монтаж оборудования",
  description: "Работаем на объекте по согласованному проекту",
  phone: "+79000000022",
};
before(async () => {
  process.env.STROVA_DATABASE_BACKEND = "postgres";
  delete process.env.STROVA_DATABASE_URL;
  const schema = fs.readFileSync(path.join(__dirname, "postgres/schema.sql"), "utf8");
  await sql.exec(
    schema.slice(0, schema.indexOf("ALTER TABLE strova_data.documents ENABLE")).replace(/^REVOKE .*$/gm, ""),
  );
  const query = (q, args) => sql.query(q, args);
  global.strovaPg = {
    query,
    async connect() {
      return { query, release() {} };
    },
  };
  db = new PostgresFirestore();
  await db.doc("identityGuards/phones").set({ ready: true, version: 1 });
  await saveIndividualProfile(db, auth, identity, contact);
});
after(async () => {
  await sql.close();
});

test("Registration validates contacts before creating a profile or reserving the phone", async () => {
  for (const raw of ["+7 (000) 000-00-00", "+79999999999", "01234", "7invalid9000000011"])
    assert.throws(() => contactPhone(raw), { code: "registration/invalid-phone" });
  for (const email of ["invalid", "a@b", "a@@b.com", "a@.ru", "a@b..ru", "a b@test.ru"])
    assert.throws(() => checkRegistrationEmail(email), { code: "registration/invalid-email" });
  checkRegistrationEmail("user+inbox@example.test");
  assert.equal(contactPhone("8 (900) 000-00-11"), contact.phone);
  const invalid = { ...identity, uid: "invalid" };
  const fields = { ...contact, phone: "+79000000055" };
  await assert.rejects(saveIndividualProfile(db, auth, { ...invalid, email: "missing-at" }, fields), {
    code: "registration/invalid-email",
  });
  await assert.rejects(saveIndividualProfile(db, auth, invalid, { ...fields, city: "45435" }), {
    code: "registration/invalid-city",
  });
  assert.equal(await read("users/invalid"), undefined);
  assert.equal(await read("phoneClaims/" + fields.phone), undefined);
});

test("Shared suggestions distinguish namesakes and reject numeric placeholder cities", async () => {
  const options = cityOptions(["45435", "г. Нижний Новгород", ""]);
  assert.ok(cityError("45435"));
  assert.equal(
    options.some((item) => item.value === "45435"),
    false,
  );
  const home = suggestCities(options, "нижний нов")[0].value;
  assert.equal(home, (await read("users/web-user")).city);
  assert.equal(matchesCity({ city: "г. Нижний Новгород" }, home), true);
  assert.equal(matchesCity({ city: "Москва", address: home }, home), false);
  const twins = suggestCities(options, "Киров").filter((item) => item.name === "Киров");
  assert.ok(twins.length >= 2);
  assert.notEqual(twins[0].value, twins[1].value);
  assert.ok(twins.every((item) => item.value.includes(item.region)));
  assert.equal(matchesCity({ city: twins[0].value }, twins[1].value), false);
});

test("Placement resumes with its catalog after authentication and rejects foreign destinations", () => {
  for (const kind of ["listing", "request"])
    for (const catalog of [...FREE_CATALOGS, null]) {
      const url = new URL(placementAuthLink(kind, catalog), "https://example.test");
      assert.equal(authDestination(url.search), placementPath(kind, catalog));
    }
  assert.equal(authDestination("?next=//other.test"), "/");
  assert.equal(authDestination("?next=/post/new%3Fcatalog%3Dinvalid"), "/post/new");
  assert.equal(authDestination("?next=/profile/security"), "/profile/security");
});

test("A new catalog starts empty, each offered subcategory has a valid server binding", () => {
  for (const section of FREE_CATALOGS) {
    const empty = emptyCatalogPath(section);
    assert.equal(empty.category, "");
    assert.equal(empty.subcategory, "");
    for (const option of getCatalogFormCategories(section))
      for (const subcategory of option.subcategories) {
        const path = {
          ...empty,
          category: option.category,
          catalogGroupId: option.groupId,
          catalogCategoryId: option.id,
          subcategory,
        };
        const bound = publicationCatalogPath(path, true);
        assert.equal(bound.catalogSection, section);
        assert.equal(bound.catalogCategoryId, option.id, JSON.stringify(path));
      }
  }
});

test("An incomplete or conflicting form never consumes a free placement", async () => {
  const uid = identity.uid;
  await activateFreeCatalog(uid, "services");
  for (const [change, code] of [
    [{ category: "" }, "field-category"],
    [{ subcategory: "" }, "field-subcategory"],
    [{ catalogCategoryId: "old" }, "field-subcategory"],
    [{ phone: "+70000000000" }, "field-phone"],
    [{ city: "45435" }, "field-city"],
    [{ description: "" }, "field-description"],
    [{ title: "" }, "field-title"],
    [{ priceFrom: -2 }, "field-priceFrom"],
    [{ minimumWorkAmount: 0 }, "field-minimumWorkAmount"],
  ]) {
    await assert.rejects(
      createPublication(uid, {
        kind: "listing",
        requestId: "form-validation-001",
        publication: { ...listing, ...change },
      }),
      { code },
    );
  }
  assert.equal((await getFreePlacement(uid)).services.remaining, 3);
});

test("Saving a different contact and retrying preserves the profile and charges only one slot", async () => {
  const uid = identity.uid;
  await activateFreeCatalog(uid, "services");
  const input = {
    kind: "listing",
    requestId: "listing-fields-001",
    publication: { ...listing, authorId: "someone-else", verified: true },
  };
  const { id } = await createPublication(uid, input);
  assert.equal((await createPublication(uid, input)).id, id);
  const saved = await read("listings/" + id);
  assert.equal(saved.phone, listing.phone);
  assert.equal(saved.city, listing.city);
  assert.equal(saved.authorId, uid);
  assert.notEqual(saved.verified, true);
  assert.equal((await getFreePlacement(uid)).services.remaining, 2);
  const profile = await read("users/" + uid);
  assert.equal(profile.phone, contact.phone);
  assert.equal(profile.city, contact.city);
  assert.equal(await read("phoneClaims/" + listing.phone), undefined);
});

test("Customer requests use the selected contact, with profile fallback for older clients", async () => {
  const uid = identity.uid;
  const request = { ...listing, customerPhone: "+79000000033", budgetFrom: 50, budgetTo: 200 };
  const { id } = await createPublication(uid, {
    kind: "request",
    requestId: "request-fields-001",
    publication: request,
  });
  assert.equal((await read("customerRequests/" + id)).customerPhone, request.customerPhone);
  const old = await createPublication(uid, {
    kind: "request",
    requestId: "request-fields-002",
    publication: { ...listing, title: "Заявка из приложения" },
  });
  assert.equal((await read("customerRequests/" + old.id)).customerPhone, contact.phone);
  assert.equal((await read("users/" + uid)).phone, contact.phone);
  assert.equal(optionalNumber("12,5"), 12.5);
  assert.ok(publicationIssues("request", { ...request, budgetTo: 0 }).budgetTo);
  assert.ok(publicationIssues("listing", { ...listing, priceFrom: "-12" }).priceFrom);
});

test("The active floor tiler wins over paving materials in the city and country searches", () => {
  const query = "  ПЛИТОЧНИК  ";
  const active = {
    city: contact.city,
    title: "Плиточник",
    category: "🪵 Полы",
    subcategory: "Плиточник",
    catalogSection: "services",
    status: "active",
    moderationStatus: "approved",
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 86400000),
  };
  const paving = {
    ...active,
    city: "Москва",
    title: "Тротуарная плитка/брусчатка",
    category: "🧰 Материалы",
    subcategory: "Тротуарная плитка/брусчатка",
    catalogSection: "materials",
  };
  for (const city of [contact.city, ""]) {
    const candidates = [
      paving,
      { ...active, status: "closed" },
      { ...active, moderationStatus: "pending" },
      active,
    ].filter((item) => isPublicationApproved(item) && matchesCity(item, city));
    const scores = new Map(candidates.map((item) => [item, publicationSearchRelevanceScore(item, query)]));
    assert.deepEqual(
      rankedPublications(
        candidates.filter((item) => scores.get(item) >= 0),
        scores,
        query,
      ),
      [active],
    );
  }
});

const { editAccountPublication } = require("../src/lib/publication-create-server");
const {
  matchesPaymentMethod,
  publicationPaymentLabel,
  paymentMethodsError,
} = require("../src/lib/payment-methods");
const { filterNearbyPublications, indexNearbyPublication } = require("../src/lib/nearby");

test("Only explicit choices are displayed and filtered, including legacy values and VAT", () => {
  for (const raw of [["cash"], ["transfer"], ["cash", "transfer"], "cash_or_transfer"]) {
    assert.equal(publicationPaymentLabel({ paymentMethods: raw }), "Наличка / перевод");
    assert.equal(matchesPaymentMethod({ paymentMethods: raw }, "cash_or_transfer"), true);
  }
  assert.equal(publicationPaymentLabel({ paymentMethod: "bank_account" }), "Оплата по расчётному счёту");
  for (const item of [
    {},
    { paymentMethods: [] },
    { paymentMethods: ["cash", "bank_account"] },
    { acceptsVat: true },
    { accountType: "ooo", bankDetails: {} },
  ]) {
    assert.equal(publicationPaymentLabel(item), "");
    assert.equal(matchesPaymentMethod(item, "cash_or_transfer"), false);
    assert.equal(matchesPaymentMethod(item, "bank_account"), false);
    assert.equal(matchesPaymentMethod(item, ""), true);
  }
  for (const raw of ["bank_account", ["other"], ["cash_or_transfer", "bank_account"], [{}]])
    assert.ok(paymentMethodsError(raw));
  const rows = [
    { id: "a", kind: "contractor", paymentMethods: ["cash"] },
    { id: "b", kind: "contractor", paymentMethods: ["bank_account"], acceptsVat: true },
    { id: "c", kind: "request", paymentMethods: ["bank_account"] },
    { id: "d", kind: "request", acceptsVat: true },
  ].map((item) =>
    indexNearbyPublication(
      { ...listing, ...item, status: "active", moderationStatus: "approved", createdAt: new Date() },
      null,
      null,
    ),
  );
  const filter = (paymentMethod, onlyVat = false) =>
    filterNearbyPublications(rows, {
      city: "",
      section: "",
      categoryId: "",
      subcategory: "",
      search: "",
      priceMin: "",
      priceMax: "",
      radius: null,
      mainActions: [],
      features: [],
      paymentMethod,
      onlyVat,
    })
      .map((row) => row.item.id)
      .sort();
  assert.deepEqual(filter(""), ["a", "b", "c", "d"]);
  assert.deepEqual(filter("cash_or_transfer"), ["a"]);
  assert.deepEqual(filter("bank_account"), ["b", "c"]);
  assert.deepEqual(filter("bank_account", true), ["b"]);
});

test("Payment options survive creation, unrelated edits and changes in both publication types", async () => {
  for (const kind of ["listing", "request"]) {
    const uid = "payment-owner-" + kind;
    await db.doc("users/" + uid).set({ ...contact, accountType: "individual" });
    await activateFreeCatalog(uid, "services");
    const { id } = await createPublication(uid, {
      kind,
      requestId: "payment-fields-001",
      publication: {
        ...listing,
        paymentMethods: ["bank_account"],
        acceptsVat: true,
        bankDetails: { accountNumber: "not public" },
      },
    });
    const key = (kind === "listing" ? "listings/" : "customerRequests/") + id;
    const saved = await read(key);
    assert.deepEqual(saved.paymentMethods, ["bank_account"]);
    assert.equal(saved.acceptsVat, true);
    assert.equal(saved.bankDetails, undefined);
    const edit = (publication, owner = uid) => editAccountPublication(owner, { kind, id, publication });
    await edit({ acceptsVat: false });
    await edit({ paymentMethods: [] });
    assert.deepEqual((await read(key)).paymentMethods, ["bank_account"]);
    await assert.rejects(edit({ paymentMethods: ["cash_or_transfer"] }, "not-the-author"));
    await assert.rejects(edit({ paymentMethods: ["other"] }));
    await assert.rejects(edit({ paymentMethods: ["cash_or_transfer", "bank_account"] }));
    await edit({ paymentMethods: ["transfer"] });
    const updated = await read(key);
    assert.deepEqual(updated.paymentMethods, ["cash_or_transfer"]);
    assert.equal(updated.acceptsVat, false);
    assert.equal(updated.createdAt.toMillis(), saved.createdAt.toMillis());
  }
});

test("Archive restore checks owner, snapshot, timestamps and existing values, then safely repeats", async () => {
  const script = fs.readFileSync(path.join(__dirname, "postgres/restore-payment-methods.sql"), "utf8");
  const run = async () => (await sql.exec(script)).flatMap((r) => r.rows).find((r) => r.mode);
  assert.equal(Number((await run()).recoverable), 0);
  await sql.exec(
    "CREATE SCHEMA strova_migration; CREATE TABLE strova_migration.documents(backup_id text,document_path text,missing_parent boolean,sha256 text,payload text); INSERT INTO strova_data.migration_state(backup_id,source_documents,missing_parents,schema_version,import_version_max,import_digest) VALUES('import',10,0,1,1,'test');",
  );
  const when = new Date("2026-10-12T10:01:02.321Z");
  const ids = [
    "good",
    "existing",
    "different-owner",
    "other-snapshot",
    "invalid-hash",
    "conflict",
    "different-time",
    "unrelated",
    "request",
  ];
  for (const id of ids) {
    const key = id === "request" ? "customerId" : "authorId";
    const p = (id === "request" ? "customerRequests/" : "listings/") + id;
    await db
      .doc(p)
      .set({
        [key]: "archived-owner",
        title: "Старое объявление",
        createdAt: when,
        ...(id === "existing" ? { paymentMethods: ["cash"] } : {}),
      });
    const payments =
      id === "request" ? ["cash", "transfer"] : id === "conflict" ? ["bank_account", "cash"] : ["bank_account"];
    const doc = JSON.stringify({
      name: "projects/stroika-ru/databases/(default)/documents/" + (id === "unrelated" ? "listings/other" : p),
      fields: {
        [key]: { stringValue: id === "different-owner" ? "someone-else" : "archived-owner" },
        createdAt: { timestampValue: id === "different-time" ? "2026-10-12T10:01:02.322Z" : when.toISOString() },
        paymentMethods: { arrayValue: { values: payments.map((stringValue) => ({ stringValue })) } },
        bankDetails: { stringValue: "private" },
      },
    });
    await sql.query(
      "INSERT INTO strova_migration.documents VALUES($1,$2,false,encode(sha256(convert_to($3,'UTF8')),'hex'),$4)",
      [id === "other-snapshot" ? "other" : "import", p, id === "invalid-hash" ? "changed" : doc, doc],
    );
  }
  const preview = await run();
  assert.equal(Number(preview.recoverable), 2);
  assert.equal(Number(preview.restored), 0);
  assert.equal((await read("listings/good")).paymentMethods, undefined);
  await sql.exec("SET strova.restore_payments = 'apply'");
  assert.equal(Number((await run()).restored), 2);
  assert.equal(Number((await run()).restored), 0);
  await sql.exec("RESET strova.restore_payments");
  const restored = await read("listings/good");
  assert.deepEqual(restored.paymentMethods, ["bank_account"]);
  assert.equal(restored.bankDetails, undefined);
  assert.equal(restored.createdAt.toMillis(), when.getTime());
  assert.equal(restored.title, "Старое объявление");
  assert.deepEqual((await read("customerRequests/request")).paymentMethods, ["cash_or_transfer"]);
  assert.deepEqual((await read("listings/existing")).paymentMethods, ["cash"]);
  for (const id of ids.slice(2, -1)) assert.equal((await read("listings/" + id)).paymentMethods, undefined);
  const updated = await sql.query(
    "SELECT revision FROM strova_data.revisions WHERE key=strova_data.path_key('doc:listings/good')",
  );
  assert.equal(Number(updated.rows[0].revision), 2);
});

test("Comparison shows the saved method without inventing a default", () => {
  const { comparisonListing, COMPARISON_ROWS } = require("../src/lib/listingComparison");
  assert.ok(COMPARISON_ROWS.some((row) => row.key === "payment"));
  const compare = (fields) => comparisonListing("item", { ...listing, ...fields }, null, []).payment;
  assert.equal(compare({ paymentMethods: ["cash"] }), "Наличка / перевод");
  assert.equal(compare({ paymentMethods: ["bank_account"] }), "Оплата по расчётному счёту");
  assert.equal(compare({ acceptsVat: true }), "Не указан");
});
