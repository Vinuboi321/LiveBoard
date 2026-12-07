/* What the app hosting the classroom can plug in. LiveBoard (client.tsx) adds the pilot's Feedback form here; the
   stand-alone classroom adds nothing, and the button doesn't show. */
type Feedback=(role:'teacher'|'student')=>void;
let feedback:Feedback|null=null;
export const setFeedback=(f:Feedback|null)=>{feedback=f};
export const feedbackHook=()=>feedback;
