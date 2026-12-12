// Run from the project root with node --test scripts/password-reset.test.cjs.
// Real PostgreSQL adapter on in-memory PGlite. No external accounts or mail.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");

const sql = new PGlite();
const users = new Map(), mail = [], mutations = [];
const admin = {
  async getUser(uid) {
    if (!users.has(uid)) throw Object.assign(new Error(), {code:"auth/user-not-found"});
    return {...users.get(uid)};
  },
  async getUserByEmail(address) {
    return this.getUser([...users.values()].find(u => u.email === address)?.uid);
  },
  async updateUser(uid, data) {
    if (uid === "failed") throw new Error("offline");
    mutations.push(uid);
    Object.assign(users.get(uid), data, {tokensValidAfterTime:"changed"});
  },
  async revokeRefreshTokens(uid) { users.get(uid).revoked = true; },
  async verifyIdToken() { return {uid: "regular"}; },
  async createCustomToken(uid, claims) { return {uid, claims}; },
};
const src = path.resolve(__dirname, "../src");
const load = Module._load;
const smtp = require("nodemailer");
const stream = smtp.createTransport({streamTransport:true, buffer:true});
let db, config, firstAttempt;
Module._load = function(request,parent,isMain) {
  if (request === "./firebase-admin" && parent.filename.startsWith(src + path.sep))
    return {getRawAdminAuth: () => admin, getAdminDb: () => db};
  if (request === "nodemailer") return {createTransport(options) {
    config = options;
    return {async sendMail(message) {
      if (message.to.address === "offline@example.test") throw Object.assign(new Error(message.text), {code:"EAUTH"});
      if (message.to.address === "temporary@example.test" && !firstAttempt) {
        firstAttempt = message.text;
        throw Object.assign(new Error("try later"), {responseCode: 451});
      }
      const out = await stream.sendMail(message);
      assert.match(out.message.toString(), /Content-ID: <helmet@strovaru.ru>/i);
      mail.push(message);
      return {accepted:[message.to.address]};
    }};
  }};
  return load.call(this, request.startsWith("@/") ? path.join(src,request.slice(2)) : request, parent, isMain);
};
require.extensions[".ts"] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,file);
const { PostgresFirestore } = require("../src/lib/database/postgres");
const { Timestamp } = require("../src/lib/database/admin-values");
const { prepareReset,confirmReset } = require("../src/lib/password-reset-server");
const { startSecurityLogin,completeSecurityLogin } = require("../src/lib/account-security-server");
const { assertAccountSession } = require("../src/lib/account-security-session");
const { digest,opaqueId,checkPassword,hashPassword,newTotp,encryptSecret } = require("../src/lib/account-security-crypto");
const { resetMailPassword } = require("../src/lib/password-reset-mail");
const password = "Private-test-53";
const invalid = {code:"security/reset-invalid"};
const query = (s,args) => sql.query(s,args);
const state = uid => db.doc("accountSecurity/"+uid);
function user(uid) { users.set(uid,{uid,email:uid+"@example.test",tokensValidAfterTime:"start",password:"before-test"}); }
async function request(uid,source="web") {
  const count = mail.length;
  const job = await prepareReset({email:uid+"@example.test",source},"shared");
  assert.equal(mail.length,count);
  await job();
  if (mail.length === count) return null;
  const link = new URL(mail.at(-1).text.match(/https:\/\/\S+/)[0]);
  assert.equal(link.origin+link.pathname,"https://strovaru.ru/reset-password");
  assert.equal(link.search,"");
  const params = new URLSearchParams(link.hash.slice(1));
  assert.equal(params.get("source"),source==="app"?"app":null);
  const token=params.get("token");
  assert.match(token,/^[a-f0-9]{64}$/);
  return token;
}
before(async () => {
  process.env.STROVA_MFA_ENCRYPTION_KEY = Buffer.alloc(32,1).toString("base64");
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "local";
  process.env.STROVA_RESET_MAIL_PASSWORD = "mock";
  const schema=fs.readFileSync(path.join(__dirname,"postgres/schema.sql"),"utf8");
  await sql.exec(schema.slice(0,schema.indexOf("CREATE TABLE IF NOT EXISTS strova_data.migration_state")).replace(/^REVOKE .*$/gm,""));
  // PGlite has one connection. Serialize independent transactions for the race test.
  let previous = Promise.resolve();
  global.strovaPg = {query,async connect(){
    let release;
    const wait = previous;
    previous = new Promise(resolve => { release = resolve; });
    await wait;
    return {query,release};
  }};
  db = new PostgresFirestore();
  global.fetch = async (url,options) => {
    assert.match(url,/accounts:signInWithPassword/);
    const input=JSON.parse(options.body), u=await admin.getUserByEmail(input.email);
    return u.password===input.password ? Response.json({idToken:"local"}) :
      Response.json({error:{message:"INVALID_PASSWORD"}},{status:400});
  };
});
after(async()=>{ await sql.close(); });

test("only the chosen Mail account can supply the fallback password", async()=>{
  delete process.env.STROVA_RESET_MAIL_PASSWORD;
  process.env.SMTP_USER="other@example.test";
  process.env.SMTP_PASS="mock";
  assert.throws(resetMailPassword,{code:"security/mail-unavailable"});
  process.env.SMTP_USER="strova-help@mail.ru";
  assert.equal(resetMailPassword(),"mock");
  await assert.rejects(prepareReset({email:"a@example.test\r\nBcc: other@example.test"},"shared"),{code:"auth/invalid-email"});
});
test("no disclosure of missing, disabled, blocked or deleting accounts, rate limit even on missing mail", async()=>{
  for (const id of ["disabled","blocked","deleted"]) user(id);
  users.get("disabled").disabled=true;
  await db.doc("users/blocked").set({moderationStatus:"blocked"});
  await db.doc("accountDeletionJobs/deleted").set({active:true});
  for (const id of ["absent","disabled","blocked","deleted","absent","absent"]) assert.equal(await request(id),null);
  await assert.rejects(request("absent"),{code:"security/too-many-requests"});
});
test("branded email, one use, sibling invalidation, new website login, old session invalidated",async()=>{
  user("regular");
  await state("regular").set({pending:{id:"old"}});
  const sibling=await request("regular"), token=await request("regular","app");
  assert.equal(config.host,"smtp.mail.ru");
  assert.equal(config.port,465);
  assert.equal(config.secure,true);
  const msg=mail.at(-1);
  assert.deepEqual(msg.from,{name:"Строва",address:"strova-help@mail.ru"});
  assert.deepEqual(msg.envelope.to,["regular@example.test"]);
  assert.match(msg.html,/cid:helmet@strovaru.ru/);
  assert.ok(msg.html.includes(token+"&amp;source=app"));
  const body=(await query("select body::text from strova_data.documents")).rows;
  assert.ok(!JSON.stringify(body).includes(token));
  assert.equal(users.get("regular").password,"before-test");
  await assert.rejects(confirmReset({token,password:"123"}),{code:"security/reset-password"});
  const results=await Promise.allSettled([confirmReset({token,password}),confirmReset({token,password})]);
  assert.equal(results.filter(r=>r.status==="fulfilled" && r.value.changed).length,1);
  assert.equal(mutations.filter(uid=>uid==="regular").length,1);
  await assert.rejects(confirmReset({token:sibling,password}),invalid);
  await assert.rejects(confirmReset({token,password}),invalid);
  assert.equal((await state("regular").get()).data().pending,undefined);
  await assert.rejects(assertAccountSession(db,{uid:"regular",auth_time:1}),{code:"security/session-expired"});
  await assert.rejects(startSecurityLogin({email:"regular@example.test",password:"before-test"}),{code:"auth/invalid-credential"});
  const {customToken}=await startSecurityLogin({email:"regular@example.test",password});
  await assertAccountSession(db,{uid:customToken.uid,...customToken.claims});
  assert.ok(!JSON.stringify((await query("select body::text from strova_data.documents")).rows).includes(password));
});
test("expiry, deleted or modified identity, changed credential and blocked user all fail closed",async()=>{
  for (const id of ["expired","removed","changed","version","banned","deleting"]) {
    user(id);
    const token=await request(id);
    if(id==="expired") await db.doc("accountSecurityChallenges/"+digest("password-reset:"+token)).update({expiresAt:Timestamp.fromMillis(1)});
    if(id==="removed") users.delete(id);
    if(id==="changed") users.get(id).email="other@example.test";
    if(id==="version") users.get(id).tokensValidAfterTime="elsewhere";
    if(id==="banned") await db.doc("users/"+id).set({moderationStatus:"blocked"});
    if(id==="deleting") await db.doc("accountDeletionJobs/"+id).set({active:true});
    await assert.rejects(confirmReset({token,password}),invalid);
    assert.ok(!mutations.includes(id));
  }
});
test("TOTP secret and backup codes survive, old challenge and old password fail, correct second factor is still required",async()=>{
  const uid="protected";
  user(uid);
  const totp=newTotp("protected@example.test");
  const secret=encryptSecret(uid,totp.secret.base32);
  await state(uid).set({enabled:true,epoch:opaqueId(),secret,passwordHash:await hashPassword("old-factor"),
    recoveryHashes:["original"],credentialState:"locked",firebaseValidAfter:"start"});
  const earlier=await startSecurityLogin({email:"protected@example.test",password:"old-factor"});
  const token=await request(uid);
  assert.deepEqual(await confirmReset({token,password}),{changed:true});
  const data=(await state(uid).get()).data();
  assert.ok(data.enabled && data.secret===secret && data.credentialState==="locked");
  assert.deepEqual(data.recoveryHashes,["original"]);
  assert.equal(await checkPassword(password,data.passwordHash),true);
  assert.notEqual(users.get(uid).password,password);
  assert.ok(users.get(uid).revoked);
  await assert.rejects(completeSecurityLogin({challenge:earlier.challenge,code:totp.generate()}),{code:"security/session-expired"});
  await assert.rejects(startSecurityLogin({email:"protected@example.test",password:"old-factor"}),{code:"auth/invalid-credential"});
  const result=await startSecurityLogin({email:"protected@example.test",password});
  assert.ok(result.challenge && !result.customToken);
  const {customToken}=await completeSecurityLogin({challenge:result.challenge,code:totp.generate()});
  await assertAccountSession(db,{uid,...customToken.claims});
});
test("provider failure never reports success and cannot replay a consumed link",async()=>{
  user("failed");
  const token=await request("failed");
  await assert.rejects(confirmReset({token,password}),{code:"security/reset-incomplete"});
  await assert.rejects(confirmReset({token,password}),invalid);
  assert.equal(users.get("failed").password,"before-test");
});
test("SMTP failures log only a safe code",async(t)=>{
  user("offline");
  const errors = t.mock.method(console,"error",()=>{});
  assert.equal(await request("offline"),null);
  assert.deepEqual(errors.mock.calls.map(c=>c.arguments),[["[reset-mail] smtp EAUTH"]]);
});
test("temporary rejection retries once using the identical link",async()=>{
  user("temporary");
  assert.ok(await request("temporary"));
  assert.equal(firstAttempt,mail.at(-1).text);
});
