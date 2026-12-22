// An in-memory stand-in for the classmate challenge functions in supabase/schema.sql (class_mates, challenge_send,
// my_challenges, challenge_finish, challenge_decline, and the marker-map ones: set_map_sharing, my_map_sharing,
// classmate_map). A crew (a class of kind "crew", src/friends/friends.ts) counts and maps all of a member's notes. Same rules as the SQL, which tests/sql/challenges.sql checks for
// real: only classmates, 3 to 15 well-formed questions (30 for a game), each player plays once with a possible score,
// only the two players see a challenge. `onChange(type, row)` is told about every write, for the faked Realtime socket.
const crypto = require("node:crypto");
class FakeChallenges {
  /** `classes`: a FakeClasses (who is in which class); `rows(uid)`: a user's synced notes and markers. */
  constructor(classes, rows) { this.classes = classes; this.rows = rows; this.list = []; this.onChange = null; }
  mate(classId, uid) { return this.classes.members.find(m => m.class_id === classId && m.user_id === uid); }
  canSee(uid, row) { return uid === row.from_user || uid === row.to_user; }
  crew(classId) { return this.classes.classes.get(classId)?.kind === "crew"; }
  week(m, since) {
    const crew = this.crew(m.class_id);
    if (!m.course_id && !crew) return { pages: 0, markers: 0, mastered: 0 };
    const { notes, markers } = this.rows(m.user_id);
    const ns = notes.filter(n => !n.deleted && (crew || n.data.courseId === m.course_id)), ids = new Set(ns.map(n => n.id));
    const ks = markers.filter(k => !k.deleted && ids.has(k.data.noteId));
    const on = id => ks.filter(k => k.data.noteId === id).length;
    return {
      pages: ns.filter(n => n.updated_at > since && ((String(n.data.plain || "").length >= 400 && !(n.data.pdf && typeof n.data.pdf === "object")) || on(n.id) >= 3)).length,
      markers: ks.filter(k => /^\d{1,16}$/.test(String(k.data.createdAt)) && Number(k.data.createdAt) > since).length,
      mastered: ks.filter(k => String(k.data.mastery) === "2" && k.updated_at > since).length
    };
  }
  side(c, uid) {
    const mine = c.from_user === uid, me = mine ? "from" : "to", them = mine ? "to" : "from";
    return { id: c.id, class_id: c.class_id, game: c.game, live: c.live, title: c.title, mine, them: mine ? c.to_name : c.from_name, questions: c.questions,
      my_score: c[me + "_score"], my_right: c[me + "_right"], my_detail: c[me + "_detail"], their_score: c[them + "_score"], their_right: c[them + "_right"], their_detail: c[them + "_detail"],
      declined: c.declined, created_at: new Date(c.created).toISOString(), finished_at: c.finished ? new Date(c.finished).toISOString() : null };
  }
  tell(type, c) { this.onChange?.(type, { ...c }); }
  /** Returns the RPC's answer, throws its error, or returns undefined when `name` isn't one of these. */
  rpc(name, b, uid) {
    if (!["class_mates", "challenge_send", "my_challenges", "challenge_finish", "challenge_decline", "set_map_sharing", "my_map_sharing", "classmate_map"].includes(name)) return undefined;
    if (!uid) throw new Error("sign in required");
    switch (name) {
      case "class_mates": {
        const now = Date.now(), since = Math.max(b.p_since == null ? now - 7 * 864e5 : Number(b.p_since), now - 14 * 864e5);
        const mine = this.classes.members.filter(m => m.user_id === uid).map(m => m.class_id);
        return this.classes.members.filter(m => mine.includes(m.class_id) && m.user_id !== uid).map(m => {
          const c = this.classes.classes.get(m.class_id);
          return { class_id: m.class_id, class_name: c.name, user_id: m.user_id, display_name: m.display, ...this.week(m, since), shares_map: !!m.shares_map && (!!m.course_id || c.kind === "crew"), class_kind: c.kind, class_owner: c.owner };
        }).sort((x, y) => x.class_name.localeCompare(y.class_name) || x.display_name.localeCompare(y.display_name));
      }
      // marker maps: opt-in per class, only the linked course's markers, never mastery or answers
      case "set_map_sharing": {
        const me = this.mate(b.p_class, uid);
        if (!me) throw new Error("You're not in that class.");
        me.shares_map = !!b.p_on;
        return me.shares_map;
      }
      case "my_map_sharing":
        return this.classes.members.filter(m => m.user_id === uid).map(m => ({ class_id: m.class_id, class_name: this.classes.classes.get(m.class_id).name, linked: !!m.course_id || this.crew(m.class_id), shares_map: !!m.shares_map, crew: this.crew(m.class_id) }))
          .sort((x, y) => Number(y.crew) - Number(x.crew) || x.class_name.localeCompare(y.class_name)).map(({ crew: _c, ...r }) => r);
      case "classmate_map": {
        if (!this.mate(b.p_class, uid)) throw new Error("You can only see maps in a class you're in.");
        const them = b.p_user === uid ? null : this.mate(b.p_class, b.p_user);
        const crew = this.crew(b.p_class);
        if (!them || !them.shares_map || (!them.course_id && !crew)) return [];
        const { notes, markers } = this.rows(them.user_id);
        const ns = new Map(notes.filter(n => !n.deleted && (crew || n.data.courseId === them.course_id)).map(n => [n.id, n]));
        const TYPES = ["note", "question", "explain", "math", "visual", "link", "reminder"];
        return markers.filter(k => !k.deleted && ns.has(k.data.noteId) && typeof k.data.detachedAt !== "number").map(k => ({
          marker_id: k.id, note_id: k.data.noteId, note_title: String(ns.get(k.data.noteId).data.title || "").slice(0, 80), marker_text: String(k.data.text || "").slice(0, 160),
          marker_type: TYPES.includes(k.data.type) ? k.data.type : "note", placed_at: /^\d{1,16}$/.test(String(k.data.createdAt)) ? Number(k.data.createdAt) : k.updated_at,
          linked_to: Array.isArray(k.data.links) ? k.data.links.slice(0, 12).map(String) : []
        })).sort((x, y) => y.placed_at - x.placed_at).slice(0, 60);
      }
      case "challenge_send": {
        if (!b.p_to || b.p_to === uid) throw new Error("Challenge a classmate, not yourself.");
        const me = this.mate(b.p_class, uid), them = this.mate(b.p_class, b.p_to);
        if (!me || !them) throw new Error("You can only challenge someone in a class you share.");
        const qs = b.p_questions, game = b.p_game == null ? "quiz" : b.p_game, max = game === "quiz" ? 15 : 30;
        if (!["quiz", "siege", "fleet", "rush", "summit", "pairup"].includes(game)) throw new Error("Pick a game: quiz, siege, fleet, rush, summit or pairup.");
        if (!Array.isArray(qs) || qs.length < 3 || qs.length > max) throw new Error(`A challenge needs 3 to ${max} questions.`);
        qs.forEach((q, i) => {
          if (typeof q.q !== "string" || typeof q.a !== "string" || !Array.isArray(q.choices) || !q.q.length || q.q.length > 400 || q.choices.length < 2 || q.choices.length > 4 || !q.choices.includes(q.a)
            || q.choices.some(c => typeof c !== "string" || !c.length || c.length > 200)) throw new Error(`Question ${i + 1} needs its answer among 2 to 4 options.`);
        });
        const c = { id: crypto.randomUUID(), class_id: b.p_class, from_user: uid, to_user: b.p_to, from_name: me.display, to_name: them.display, live: !!b.p_live, game, title: String(b.p_title || "").slice(0, 80),
          questions: qs.map(q => ({ q: q.q, a: q.a, choices: q.choices, from: String(q.from || "").slice(0, 80) })), from_score: null, from_right: null, from_detail: null, to_score: null, to_right: null, to_detail: null,
          declined: false, created: Date.now(), finished: null };
        this.list.push(c); this.tell("INSERT", c);
        return c.id;
      }
      case "my_challenges":
        return this.list.filter(c => this.canSee(uid, c) && c.created > Date.now() - 14 * 864e5).sort((x, y) => y.created - x.created).slice(0, 50).map(c => this.side(c, uid));
      case "challenge_finish": {
        const c = this.list.find(x => x.id === b.p_id);
        if (!c || !this.canSee(uid, c)) throw new Error("Challenge not found.");
        const n = c.questions.length, s = b.p_score, r = b.p_right, quiz = c.game === "quiz";
        if (!Number.isInteger(s) || !Number.isInteger(r) || s < 0 || r < 0 || (quiz ? s > n * 200 || r > n : r > 500 || s > r * 900 + 2000)) throw new Error("That score isn't possible.");
        const me = c.from_user === uid ? "from" : "to";
        if (me === "to" && c.declined) throw new Error("You turned this challenge down.");
        if (c[me + "_score"] !== null) throw new Error("You already played this challenge.");
        Object.assign(c, { [me + "_score"]: s, [me + "_right"]: r, [me + "_detail"]: Array.isArray(b.p_detail) && b.p_detail.length <= (quiz ? n : 120) ? b.p_detail : null });
        if (c.from_score !== null && c.to_score !== null && !c.finished) c.finished = Date.now();
        this.tell("UPDATE", c);
        const v = this.side(c, uid);
        return [{ my_score: v.my_score, their_score: v.their_score }];
      }
      case "challenge_decline": {
        const c = this.list.find(x => x.id === b.p_id && x.to_user === uid && x.to_score === null);
        if (!c) throw new Error("Challenge not found.");
        c.declined = true; this.tell("UPDATE", c);
        return null;
      }
    }
  }
}
module.exports = { FakeChallenges };
