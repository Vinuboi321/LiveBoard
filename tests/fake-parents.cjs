// An in-memory stand-in for the parent functions in supabase/schema.sql ("Parents"), with the same rules:
// a link counts only once the student allows it, either side can end it, asking by email answers the same whether or
// not the account exists, and a parent gets counts only. tests/sql/check.sql checks the real functions.
const crypto = require("node:crypto");
class FakeParents {
  /** `fake` is the FakeSupabase (its profiles and rows); `emails` maps an email to a user id. */
  constructor(fake, emails = {}) { this.fake = fake; this.emails = emails; this.links = []; }
  emailOf(uid) { return Object.keys(this.emails).find(e => this.emails[e] === uid) || null; }
  rpc(name, b, uid) {
    if (!uid) throw new Error("sign in required");
    const L = this.links;
    switch (name) {
      case "parent_invite": {
        this.links = L.filter(l => !(l.student === uid && l.status === "open"));
        const code = crypto.randomBytes(5).toString("hex").slice(0, 8).toUpperCase(), exp = new Date(Date.now() + 7 * 864e5).toISOString();
        this.links.push({ id: crypto.randomUUID(), student: uid, parent: null, code, status: "open", started_by: "student", parent_name: "", expires_at: exp });
        return [{ code, expires_at: exp }];
      }
      case "parent_redeem": {
        const l = L.find(x => x.code === String(b.p_code || "").trim().toUpperCase() && x.status === "open");
        if (!l) throw new Error("That code didn't work. Codes last 7 days: ask for a new one.");
        if (l.student === uid) throw new Error("That's your own code. Give it to your parent to enter on their account.");
        if (L.some(x => x.student === l.student && x.parent === uid)) { this.links = L.filter(x => x !== l); return "already"; }
        Object.assign(l, { parent: uid, parent_name: String(b.p_name || "").trim().slice(0, 40) || "A parent", status: "asked", code: null, expires_at: null });
        return "asked";
      }
      case "parent_request": {
        const s = this.emails[String(b.p_email || "").trim().toLowerCase()];
        if (s && s !== uid && !L.some(x => x.student === s && x.parent === uid)) L.push({ id: crypto.randomUUID(), student: s, parent: uid, code: null, status: "asked", started_by: "parent", parent_name: String(b.p_name || "").trim().slice(0, 40) || "A parent", expires_at: null });
        return "sent";
      }
      case "my_parents":
        return L.filter(l => l.student === uid).map(l => ({ id: l.id, parent_name: l.parent_name, parent_email: l.parent ? this.emailOf(l.parent) : null, status: l.status, started_by: l.started_by, code: l.code, expires_at: l.expires_at }));
      case "parent_answer": {
        const l = L.find(x => x.id === b.p_id && x.student === uid);
        if (l && b.p_allow && l.status === "asked") l.status = "active";
        else if (l && !b.p_allow) this.links = L.filter(x => x !== l);
        return null;
      }
      case "parent_unlink": this.links = L.filter(x => !(x.id === b.p_id && (x.student === uid || x.parent === uid))); return null;
      case "my_students":
        return L.filter(l => l.parent === uid && l.status !== "open").map(l => ({ id: l.id, name: l.status === "active" ? ((this.fake.profiles.get(l.student) || {}).displayName || "Your student") : "", status: l.status }));
      case "parent_progress": {
        const l = L.find(x => x.id === b.p_id && x.parent === uid && x.status === "active");
        if (!l) throw new Error("This student isn't sharing with you right now.");
        const prof = this.fake.profiles.get(l.student) || {}, notes = this.fake.all("notes", l.student), courses = this.fake.all("courses", l.student);
        const subj = new Map();
        const stars = this.fake.all("markers", l.student).filter(m => !m.deleted && !m.data.deleted).map(m => {
          const n = notes.find(x => x.id === m.data.noteId), c = n && courses.find(x => x.id === n.data.courseId), key = c ? c.id : "";
          if (!subj.has(key)) subj.set(key, { name: c ? c.data.name : "Other", color: c ? c.data.color : "", unsure: 0, getting: 0, mastered: 0, total: 0 });
          const s = subj.get(key), mm = m.data.closedAt ? 2 : (m.data.mastery || 0);
          s.total++; s[["unsure", "getting", "mastered"][mm]]++;
          return { key, m: mm, at: m.data.createdAt || 0 };
        });
        const list = [...subj.entries()].sort((a, b) => b[1].total - a[1].total);
        return { name: prof.displayName || "Your student", studyDays: prof.studyDays || [], days: prof.progress || {}, subjects: list.map(x => x[1]),
          stars: stars.map(s => ({ s: list.findIndex(x => x[0] === s.key), m: s.m, at: s.at })) };
      }
    }
    return undefined;
  }
}
module.exports = { FakeParents };
