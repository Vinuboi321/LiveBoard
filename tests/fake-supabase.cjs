// An in-memory stand-in for the parts of Supabase LiveBoard uses, wired into Playwright with page.route.
// push_rows follows the same rules as supabase/schema.sql (revision check, owner check, server sequence).
class FakeSupabase {
  /** Reads the binary frame realtime-js uses for a broadcast it sends (kind 3, "user broadcast push"): one byte each for
      the kind, the lengths of join ref, ref, topic, event and metadata, and the payload's encoding (1 = JSON), then those
      strings, then the payload. Returns it as the JSON frame older clients send. */
  static unpack(raw) {
    const b = Buffer.from(raw);
    if (b[0] !== 3) throw new Error("not a broadcast push");
    let at = 7;
    const take = n => { const v = b.subarray(at, at + n).toString("utf8"); at += n; return v; };
    const jr = take(b[1]), ref = take(b[2]), topic = take(b[3]), event = take(b[4]), meta = take(b[5]);
    const body = b.subarray(at), payload = b[6] === 1 ? JSON.parse(body.toString("utf8") || "{}") : body;
    return [jr || null, ref || null, topic, "broadcast", { type: "broadcast", event, payload, ...(meta ? JSON.parse(meta) : {}) }];
  }
  constructor() { this.rows = { notes: new Map(), markers: new Map(), courses: new Map() }; this.profiles = new Map(); this.gen = new Map(); this.seq = 0; this.down = false; this.calls = []; this.beforePush = null; this.refuse = new Set(); this.more = null; this.broadcasts = []; this.sockets = new Set(); this.pcId = 0; this.canSee = () => true; this.files = null; this.fileLimits = { each: 20971520, student: 52428800 }; this.slow = 0; this.metadata = new Map(); }
  /** Turns on PDFs kept online, as running supabase/migrations/20261224_pdf_files.sql does. `files` is path -> bytes. */
  switchFilesOn() { this.files ||= new Map(); }
  used(uid) { return [...(this.files || [])].filter(([k]) => k.startsWith(uid + "/")).reduce((n, [, b]) => n + b.length, 0); }
  genOf(uid) { return this.gen.get(uid) || 0; }
  static session(uid) {
    const now = Math.floor(Date.now() / 1000);
    return { access_token: `tok-${uid}`, refresh_token: `ref-${uid}`, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, user: { id: uid, aud: "authenticated", role: "authenticated", email: `${uid.slice(-4)}@test.edu` } };
  }
  /** A token shaped like Supabase's, which supabase-js reads when one arrives in the address. */
  static jwt(uid) { const part = o => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000); return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: uid, iat: now, exp: now + 3600 })}.${Buffer.from("sig").toString("base64url")}`; }
  /** Sends a database change to Realtime listeners, as the server would after a write. */
  push(table, type, record, old = {}) {
    for (const { ws, joins } of this.sockets) for (const j of joins) {
      const ids = j.pc.filter(f => (f.table === table || f.table === "*") && (f.event === "*" || f.event === type)).map(f => f.id);
      if (!ids.length || !j.uid || (type !== "DELETE" && !this.canSee(j.uid, table, record))) continue;
      ws.send(JSON.stringify([j.jr, null, j.topic, "postgres_changes", { ids, data: { schema: "public", table, type, commit_timestamp: new Date().toISOString(), columns: [], errors: null, record: type === "DELETE" ? null : record, old_record: old } }]));
    }
  }
  listening(table) { return [...this.sockets].some(s => s.joins.some(j => j.pc.some(f => f.table === table))); }
  userOf(req) { return FakeSupabase.who((req.headers()["authorization"] || "").replace("Bearer ", "")); }
  static who(t) { const m = /^tok-([\w-]+)$/.exec(t); if (m) return m[1]; try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sub || null; } catch { return null; } }
  all(kind, uid) { return [...this.rows[kind].values()].filter(r => r.user_id === uid); }
  pushRows(uid, kind, rows) {
    return rows.map(r => {
      const cur = this.rows[kind].get(r.id);
      if ((cur && cur.user_id !== uid) || this.refuse.has(r.id) || JSON.stringify(r.data).length > 2000000) return { id: r.id, status: "invalid" };
      if (!cur) { this.rows[kind].set(r.id, { id: r.id, user_id: uid, data: r.data, updated_at: r.updated_at, deleted: !!r.deleted, rev: 1, seq: ++this.seq }); return { id: r.id, status: "ok", rev: 1 }; }
      const base = typeof r.base_rev === "number" ? r.base_rev : null;
      if ((base !== null && cur.rev === base) || (base === null && r.updated_at > cur.updated_at)) {
        Object.assign(cur, { data: r.data, updated_at: r.updated_at, deleted: !!r.deleted, rev: cur.rev + 1, seq: ++this.seq });
        return { id: r.id, status: "ok", rev: cur.rev };
      }
      return { id: r.id, status: base === null ? "stale" : "conflict", rev: cur.rev, data: cur.data, deleted: cur.deleted };
    });
  }
  /** Storage, with the migration's rules: your own folder only, a PDF one of your notes shows, 20 MB each, 50 MB in all. */
  async storage(route, req, at, uid, json) {
    if (!this.files) return json({ statusCode: "404", error: "Bucket not found" }, 400);
    if (at === "list/pdfs") { const { prefix } = JSON.parse(req.postData()); return json(prefix.replace(/\/$/, "") !== uid ? [] : [...this.files.keys()].filter(k => k.startsWith(uid + "/")).map(k => ({ name: k.split("/")[1], id: k }))); }
    if (at === "pdfs" && req.method() === "DELETE") { const gone = JSON.parse(req.postData()).prefixes.filter(k => k.startsWith(uid + "/") && this.files.delete(k)); return json(gone.map(name => ({ name }))); }
    const name = at.replace(/^(authenticated\/)?pdfs\//, ""), mine = name.startsWith(uid + "/");
    if (req.method() === "GET") return mine && this.files.has(name) ? (this.slow && await new Promise(r => setTimeout(r, this.slow)), route.fulfill({ body: this.files.get(name), contentType: "application/pdf" })) : json({ statusCode: "404", error: "not_found" }, 400);
    const body = req.postDataBuffer() || Buffer.alloc(0), id = name.split("/")[1]?.replace(".pdf", "");
    if (this.files.has(name)) return json({ statusCode: "409", error: "Duplicate" }, 400);
    if (!mine || body.length > this.fileLimits.each || this.used(uid) >= this.fileLimits.student || !this.all("notes", uid).some(r => !r.deleted && r.data.pdf?.fileId === id)) return json({ statusCode: "403", error: "Unauthorized" }, 400);
    this.files.set(name, body);
    return json({ Key: "pdfs/" + name });
  }
  async attach(page) {
    // Realtime: enough of the Phoenix protocol (vsn 2.0.0, array frames) for postgres_changes and broadcast. `push` sends
    // a change to every channel listening to that table whose user `canSee(uid, table, row)`, as Realtime does with RLS;
    // a broadcast goes to everyone else on the same topic (and back to the sender only if its channel asked for self).
    await page.routeWebSocket(/sb\.test\/realtime\/v1\/websocket/, ws => {
      const sock = { ws, joins: [] };
      this.sockets.add(sock);
      ws.onClose(() => this.sockets.delete(sock));
      ws.onMessage(raw => {
        let m; try { m = typeof raw === "string" ? JSON.parse(raw) : FakeSupabase.unpack(raw); } catch { return; }
        const [jr, ref, topic, event, payload] = Array.isArray(m) ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
        const reply = response => ws.send(JSON.stringify([jr, ref, topic, "phx_reply", { status: "ok", response }]));
        const tok = t => FakeSupabase.who(t || "");
        if (event === "phx_join") {
          const pc = (payload?.config?.postgres_changes || []).map(f => ({ ...f, id: ++this.pcId }));
          sock.joins = sock.joins.filter(j => j.topic !== topic);
          sock.joins.push({ topic, jr, pc, uid: tok(payload?.access_token), self: !!payload?.config?.broadcast?.self });
          return reply({ postgres_changes: pc });
        }
        if (event === "access_token") { const j = sock.joins.find(j => j.topic === topic); if (j) j.uid = tok(payload?.access_token); return; }
        if (event === "phx_leave") { sock.joins = sock.joins.filter(j => j.topic !== topic); return reply({}); }
        if (event === "broadcast") {
          this.broadcasts.push({ topic, event: payload?.event, payload: payload?.payload });
          for (const o of this.sockets) for (const j of o.joins) if (j.topic === topic && (o !== sock || j.self)) o.ws.send(JSON.stringify([null, null, topic, "broadcast", payload]));
          return reply({});
        }
        reply({});
      });
    });
    await page.route("http://sb.test/**", async route => {
      const req = route.request(), url = new URL(req.url()), uid = this.userOf(req);
      this.calls.push(`${req.method()} ${url.pathname}`);
      if (this.down) return route.abort("internetdisconnected");
      if (url.pathname === "/auth/v1/verify") {
        const body = JSON.parse(req.postData() || "{}");
        if (body.token !== "123456") return route.fulfill({ status: 403, json: { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" } });
        return route.fulfill({ json: FakeSupabase.session(this.codeUser) });
      }
      if (url.pathname === "/auth/v1/otp") this.otp = JSON.parse(req.postData() || "{}"); // what a sign-in email request carried
      // Google: `google` is the project's switch, `googleUser` who picks an account there (null = they cancel). Google's own
      // page is skipped: /authorize goes straight back to the app the way Supabase's callback does.
      if (url.pathname === "/auth/v1/settings") return route.fulfill({ json: { external: { email: true, google: !!this.google } } });
      if (url.pathname === "/auth/v1/authorize") {
        this.authorize = Object.fromEntries(url.searchParams);
        const back = url.searchParams.get("redirect_to");
        if (this.googleUser === undefined) return route.fulfill({ contentType: "text/html", body: "<h1>Google's page</h1>" });
        const s = this.googleUser && FakeSupabase.session(this.googleUser);
        const hash = s ? new URLSearchParams({ access_token: FakeSupabase.jwt(this.googleUser), expires_at: s.expires_at, expires_in: 3600, provider_token: "goog", refresh_token: s.refresh_token, token_type: "bearer" })
          : new URLSearchParams({ error: "access_denied", error_description: "The user denied the request" });
        return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(back + "/#" + hash)})</script>` });
      }
      if (url.pathname === "/auth/v1/user") {
        const who = uid || this.codeUser;
        const u = { ...FakeSupabase.session(who).user, user_metadata: this.metadata.get(who) || {} };
        if (req.method() === "PUT") { this.metadata.set(who, { ...u.user_metadata, ...JSON.parse(req.postData()).data }); u.user_metadata = this.metadata.get(who); }
        return route.fulfill({ json: u });
      }
      if (url.pathname.startsWith("/auth/v1/")) return route.fulfill({ json: {} });
      const json = (b, status = 200) => route.fulfill({ status, json: b, headers: { "content-type": "application/json" } });
      // functions granted to anon in the real schema (send_feedback) can be called without signing in, if a test opts in
      if (!uid && this.anonRpc?.has(url.pathname.replace("/rest/v1/rpc/", "")) && this.more) {
        try { const r = await this.more(url.pathname.replace("/rest/v1/rpc/", ""), JSON.parse(req.postData() || "{}"), null); if (r !== undefined) return json(r); }
        catch (e) { return json({ code: "P0001", message: e.message }, 400); }
      }
      if (!uid) return route.fulfill({ status: 401, json: { message: "JWT required" } });
      if (url.pathname === "/rest/v1/rpc/delete_my_data") {
        for (const k of Object.keys(this.rows)) for (const [id, r] of this.rows[k]) if (r.user_id === uid) this.rows[k].delete(id);
        this.profiles.delete(uid);
        this.gen.set(uid, this.genOf(uid) + 1);
        return json(this.genOf(uid));
      }
      if (url.pathname === "/rest/v1/rpc/sync_state") return json({ gen: this.genOf(uid), ...(this.files ? { files: { used: this.used(uid), ...this.fileLimits } } : {}) });
      if (url.pathname === "/rest/v1/rpc/push_profile") {
        const { p_data, p_gen } = JSON.parse(req.postData() || "{}");
        if (p_gen !== this.genOf(uid)) return json({ status: "erased" });
        // like the real push_profile: deadlines merge per item, the copy changed last wins
        const by = new Map();
        for (const d of [...((this.profiles.get(uid) || {}).deadlines || []), ...(Array.isArray(p_data.deadlines) ? p_data.deadlines : [])]) { const have = by.get(d.id); if (!have || (d.updatedAt || 0) > (have.updatedAt || 0)) by.set(d.id, d); }
        this.profiles.set(uid, { ...p_data, deadlines: [...by.values()].sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id)) });
        return json({ status: "ok" });
      }
      if (url.pathname === "/rest/v1/rpc/push_rows") {
        const { p_kind, p_rows, p_gen } = JSON.parse(req.postData() || "{}");
        if (this.beforePush) { const hook = this.beforePush; this.beforePush = null; await hook(p_kind, p_rows); }
        if (p_gen !== this.genOf(uid)) return json(p_rows.map(r => ({ id: r.id, status: "erased" })));
        return json(this.pushRows(uid, p_kind, p_rows));
      }
      if (url.pathname.startsWith("/storage/v1/object")) return this.storage(route, req, url.pathname.replace("/storage/v1/object/", ""), uid, json);
      const kind = url.pathname.replace("/rest/v1/", "");
      if (kind === "profiles") {
        if (req.method() === "GET") return json(this.profiles.has(uid) ? [{ data: this.profiles.get(uid) }] : []);
        const body = JSON.parse(req.postData() || "{}");
        void body; return route.fulfill({ status: 403, json: { message: "profiles are written through push_profile" } }); // mirrors the read-only policy
        return route.fulfill({ status: 201, body: "" });
      }
      if (this.rows[kind] && req.method() === "GET") {
        const gt = Number((url.searchParams.get("seq") || "gt.0").replace("gt.", ""));
        const out = this.all(kind, uid).filter(r => r.seq > gt).sort((a, b) => a.seq - b.seq).slice(0, 500).map(r => ({ id: r.id, data: r.data, rev: r.rev, seq: r.seq, deleted: r.deleted }));
        return json(out);
      }
      if (this.more && url.pathname.startsWith("/rest/v1/rpc/")) {
        // other server functions (classes, live rooms) from another fake: tests/fake-classes.cjs
        try { const r = await this.more(url.pathname.replace("/rest/v1/rpc/", ""), JSON.parse(req.postData() || "{}"), uid); if (r !== undefined) return json(r); }
        catch (e) { return json({ code: "P0001", message: e.message }, 400); }
      }
      return json({ message: "not faked: " + url.pathname }, 404);
    });
  }
}
module.exports = { FakeSupabase };
