/* Live lessons and teacher classes are tucked away: LiveBoard is for one person and their friends, so Classes is for
   study groups. Nothing was deleted. This is the one switch: set ON to true and they are back everywhere (the Live now
   card, lesson codes, joining a teacher's class, and the words that mention them).
   For development and their tests, localStorage "lb-teaching" = "1" turns them on for that device.
   Someone already in a teacher's class still shares a course with that teacher, so whatever this says, Classes keeps
   showing them the class, what it shares, and Leave. The classroom itself (/classroom.html) doesn't ask this. */
const ON: boolean = false;

export function teachingOn() {
  if (ON) return true;
  try { return localStorage.getItem("lb-teaching") === "1"; } catch { return false; }
}
