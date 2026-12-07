import { useEffect, useLayoutEffect, useState } from 'react';
import './teacherTour.css';

/* The teacher's first minute: a spotlight walk through the presentation shelf, a live lesson, Classes, and (in the
   pilot) Feedback. The student side has its own marker tour (src/tour.ts); this one runs once on the teacher's
   presentation shelf, never blocks anything, and can be skipped. Only clicks Next, so it needs no server or account. */
const DONE='lb-teacher-toured';
export const teacherTourDone=()=>{try{return localStorage.getItem(DONE)==='1'}catch{return true}};
const finish=()=>{try{localStorage.setItem(DONE,'1')}catch{}};

type Step={target?:()=>Element|null;title:string;body:string};
const byText=(sel:string,re:RegExp)=>()=>[...document.querySelectorAll(sel)].find(e=>re.test(e.textContent||''))||null;

export default function TeacherTour({feedback}:{feedback:boolean}){
  const steps:Step[]=[
    {title:'LiveBoard for teaching, in one minute',body:'Teach from your own slides, let students ask with markers while you go, and see what they marked afterwards. Here is where everything lives.'},
    {target:()=>document.querySelector('.reel'),title:'Your presentations',body:'Example lessons are here to try. Open one to look around, or use <b>New presentation</b> to import the slides you already teach from.'},
    {target:byText('.library-header-actions button',/New presentation/),title:'Bring your slides',body:'Import a PDF or images, or start from scratch. Presentations stay on this device until you go live.'},
    {target:()=>document.querySelector('.deck-open'),title:'Go live',body:'Open a presentation and press <b>Start live class</b>. Students join with the code on their own device, follow along, and drop markers on what confuses them. You see the questions as they come in.'},
    {target:byText('.lib-hero button, .reel-actions button, button',/^Markers ·/),title:'What students marked',body:'Every presentation keeps the markers students placed on it, slide by slide, so you can see what confused them before the next lesson.'},
    {target:byText('.lb-top .lb-btn',/^Student notes$/),title:'Student notes',body:'The notes side of LiveBoard, the one your students use. Open it any time to see what they see.'},
    {target:byText('.lb-top .lb-btn',/^Classes$/),title:'Classes',body:'Make a class and share its code. Students join from their LiveBoard, and you see the notes, markers and quiz results they choose to share. Sign in first, so your classes are kept with your account.'},
    ...(feedback?[{target:()=>document.querySelector('#classFeedbackBtn'),title:'Tell us what you think',body:'Try a lesson or set up a class, then tap <b>Feedback</b> up here. It takes about two minutes, and honest beats nice.'}]:[])
  ];
  const [at,setAt]=useState(0),[open,setOpen]=useState(()=>!teacherTourDone()),[box,setBox]=useState<DOMRect|null>(null);
  const step=steps[at];
  useLayoutEffect(()=>{
    if(!open)return;
    let raf=0;
    const track=()=>{const el=step.target?.();const r=el?.getBoundingClientRect();setBox(r&&r.width>0?r:null);raf=requestAnimationFrame(track)};
    const el=step.target?.();el?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
    track();
    return()=>cancelAnimationFrame(raf);
  },[at,open]);
  useEffect(()=>{const k=(e:KeyboardEvent)=>{if(open&&e.key==='Escape'){finish();setOpen(false)}};addEventListener('keydown',k);return()=>removeEventListener('keydown',k)},[open]);
  if(!open)return null;
  const last=at===steps.length-1;
  const pad=8,hole=box?{left:box.left-pad,top:box.top-pad,width:box.width+pad*2,height:box.height+pad*2}:null;
  // the card sits below the spotlight if there's room, otherwise above it; centred when there's nothing to point at
  const W=Math.min(360,innerWidth-20);
  const card=hole?{left:Math.max(10,Math.min(innerWidth-W-10,hole.left)),top:hole.top+hole.height+14+220<innerHeight?hole.top+hole.height+14:Math.max(10,hole.top-14-220)}:{left:(innerWidth-W)/2,top:innerHeight*0.3};
  return <div className={'ttour'+(hole?'':' nohole')} role="dialog" aria-modal="false" aria-labelledby="ttTitle">
    <div className="tthole" style={hole||{left:innerWidth/2,top:innerHeight/2,width:0,height:0}}/>
    <div className="ttcard" style={{left:card.left,top:card.top,width:W}}>
      <div className="ttdots" aria-hidden="true">{steps.map((_,i)=><i key={i} className={i===at?'on':i<at?'done':''}/>)}</div>
      <h3 id="ttTitle">{step.title}</h3>
      <p dangerouslySetInnerHTML={{__html:step.body}}/>
      <div className="ttacts">
        {!last&&<button className="ttskip" onClick={()=>{finish();setOpen(false)}}>Skip tour</button>}
        {at>0&&<button className="ttback" onClick={()=>setAt(at-1)}>Back</button>}
        <button className="primary ttnext" id="ttNext" onClick={()=>{if(last){finish();setOpen(false)}else setAt(at+1)}}>{last?'Got it':at===0?'Show me':'Next'}</button>
      </div>
    </div>
  </div>;
}
