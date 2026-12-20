// Each landscape uses the same 480 × 200 frame. Keep the focal points at the
// edges so they remain visible beside the dial and in the small picker cards.
const repeat = (n: number, draw: (i: number) => string) => Array.from({length:n}, (_,i) => draw(i)).join("");
const path = (d:string, fill:string) => `<path d="${d}" fill="${fill}"/>`;
const line = (d:string, color:string, width=1) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
const dot = (x:number,y:number,r:number,c:string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const group = (x:number,y:number,s:number,art:string,angle=0) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${s})">${art}</g>`;
const star = path("M0 -5L1 -1 5 0 1 1 0 5 -1 1 -5 0 -1 -1Z","#fffbd7");
const stars = repeat(36,i=>group((i*97)%480,(i*i*23)%126,.3+i%4*.15,star));
const sun = (x:number,y:number,r:number,c:string) => dot(x,y,r*1.65,c+"22")+dot(x,y,r*1.24,c+"33")+dot(x,y,r,c);
const hills = (color:string) => path("M0 119Q60 94 164 135T344 133Q420 88 480 112V200H0Z",color);
const cloud = path("M0 0Q4 -8 15 -7C18 -25 43 -22 47 -10Q59 -13 64 -4Q76 -5 79 0Z","#ffffff80");
const bird = line("M-7 -3Q-1 -3 0 1Q2 -4 7 -4","#244354",1.6);

function fir(x:number,y:number,s:number,green:string,trim=false) {
  return group(x,y,s,path("M-3 0V-22H3V0","#703638")+
    repeat(4,j=>{
      const i=3-j;
      return group(0,-47+i*14,.64+i*.21,
      path("M0 -29Q-8 -10 -21 -1Q0 8 21 -1Q9 -10 0 -29",green)+
      (trim && i>0 ? "" : path("M0 -30Q-6 -17 -14 -12Q-5 -10 0 -15Q6 -10 14 -12Q5 -20 0 -30","#edfaffdc"))+
      (trim?line("M-15 -6Q-3 3 15 -8","#ffc552",1.3)+dot(-9,-4,2.7,"#ff4855")+dot(0,-2,2,"#fff9ad")+dot(10,-5,2.4,"#ffbe26"):""));
    })+
    (trim?group(0,-67,1.4,path("M0 -7L2 -2 7 -2 3 1 4 6 0 3 -4 6 -3 1 -7 -2 -2 -2Z","#ffcd43")):""));
}
function snow(night:boolean,holiday:boolean) {
  const ice=night?"#5577ae":"#bfdcec", snow=night?"#aecfee":"#fffefd";
  const cabin = path("M-25 0V-26L0 -46 25 -26V0","#a53337")+path("M10 -32V-49H17V-30","#863c42")+
    line("M-30 -24L0 -50 30 -24","#632e39",8)+line("M-31 -27L0 -53 31 -27",snow,6)+
    path("M-6 0V-19H6V0","#4e2330")+dot(0,-29,5,"#ffdf75")+
    repeat(2,i=>group(i*32-16,-13,1,dot(0,0,12,"#ffcb4830")+path("M-5 -6H5V6H-5Z","#ffe28b")+line("M0 -6V6M-5 0H5","#a55436",1.4)));
  return sun(holiday?384:82,55,21,"#fff9cf")+
    (holiday?hills(night?"#386468":"#95c6bd"):
      path("M0 104L55 43 89 87 108 71 196 140 315 128 390 58 409 80 443 24 480 76V184H0",ice)+
      path("M25 76L55 43 80 75 55 61 51 72 45 63ZM407 82L443 24 480 76 447 51 441 64 434 51Z",snow)+
      path("M0 120L23 93 135 146 340 134 407 89 480 125V175H0",night?"#335386":"#7da6cf"))+
    repeat(23,i=>fir(i*22,153+(i*9)%16,.4+i%5*.09,holiday?"#38766e":"#416799"))+
    path("M0 143Q135 176 240 148T480 146V200H0Z",ice)+
    (holiday?fir(9,175,1.46,"#104d44")+fir(60,177,1.98,"#096043",true)+fir(462,163,1.49,"#104d44")+group(411,171,1.29,cabin):
      fir(16,175,1.65,"#193e66")+fir(55,179,1.1,"#285783")+fir(446,166,1.45,"#1f4575")+fir(476,171,1.95,"#193e66"))+
    path("M0 166Q60 191 175 168T360 171Q415 155 480 172V200H0Z",snow)+
    path("M0 176Q65 167 158 191T383 181L480 165V200H0Z",ice)+
    path("M0 193Q68 170 162 198Q363 170 480 190V200H0",snow)+
    repeat(70,i=>dot(i*137%480,(i*i*7+19*i)%173,1+i%3*.35,"#ffffffcf"));
}
function beach(night:boolean) {
  const sea=night?"#11647b":"#14bcca",palm=night?"#063843":"#086559";
  const frond=path("M0 0Q29 -25 70 9L52 4 47 -1 49 4 37 3 30 -3 32 3 22 2 16 -3 18 2Z",palm);
  return sun(400,87,31,night?"#ff9261":"#ffce3d")+group(331,88,.57,cloud)+group(72,55,.68,cloud)+
    group(367,51,.87,bird)+group(354,60,.6,bird)+
    path("M0 114Q63 86 108 115L136 121H325Q406 116 435 99T480 87V154H0",night?"#415381":"#4db4a7")+
    path("M0 120H480V200H0Z",sea)+
    repeat(13,i=>line(`M${379+i*13%24} ${122+i*3}h${35-i*2}`,"#fff6b8aa",2))+
    path("M0 145Q80 174 205 151T480 146V200H0",night?"#118c9a":"#55dfcf")+
    repeat(10,i=>line(`M${65+i*91%326} ${126+i*11%24}q6 -2 12 0t12 0`,"#fffdea83",1.5))+
    path("M0 151Q108 148 189 177T480 154V200H0",night?"#df9277":"#ffe095")+
    line("M0 151Q108 148 189 177T480 154","#fffee3",4)+
    group(62,69,1,path("M-44 106Q-37 39 0 0Q-25 47 -28 106Z",palm)+line("M-29 58l7 3M-33 72l7 3M-36 86l8 3","#ffe09566",2)+
      [-54,-20,14,58,116,155,198].map((a,i)=>group(0,0,.76+i%3*.13,frond,a)).join(""))+
    group(433,126,1,line("M0 0V52","#93464c",4)+path("M-43 1Q0 -47 43 1Q33 10 21 1Q9 10 0 1Q-9 10 -21 1Q-33 10 -43 1","#ff5346")+
      path("M-21 1Q-14 -17 0 -23V1Q-10 10 -21 1M21 1Q14 -17 0 -23Q28 -18 43 1Q32 10 21 1","#fff8e3"),14)+
    line("M396 181h44M39 175h23M80 185h8","#b66b4a88",3);
}

function orchard(night:boolean,fall:boolean) {
  const colors=fall?["#ae3724","#f27525","#ffb431"]:["#de6291","#ff9eb4","#ffe0dd"];
  const meadow=fall?(night?"#9d492d":"#f4a537"):(night?"#377955":"#93cf70");
  const tree=path("M-11 0Q-1 -50 -7 -115L3 -121 5 -66 28 -97 6 -53 10 0Z","#633844")+
    line("M0 -55L-34 -92M2 -77L34 -120","#633844",5);
  const crown=repeat(19,i=>dot(i*37%80-40,-86-(i*17%49),18+i%6,colors[i%3]))+
    repeat(20,i=>dot(i*23%100-50,-82-(i*37%67),3+i%4,colors[(i+1)%3]+"b3"));
  const leaf=fall?path("M0 -10L3 -4 6 -6 5 0 10 -1 6 5 1 5 0 10 -1 5 -6 5 -10 -1 -5 0 -6 -6 -3 -4Z","#e95323"):
    repeat(5,i=>group(0,0,1,dot(0,-5,4,"#ffdeeb"),72*i))+dot(0,0,2.2,"#ffb833");
  return sun(363,64,23,"#fff3b1")+group(289,76,.85,cloud)+hills(fall?"#ca6034":"#62a47d")+
    path("M0 110Q104 168 256 132T480 124V200H0",meadow)+
    path("M269 130Q197 150 269 162T206 200H304Q357 176 280 156T269 130","#fff0bca6")+
    group(36,169,1,tree+crown)+group(450,171,.89,tree+crown)+
    path("M0 158Q122 179 235 200H0M480 152Q411 162 320 200H480",fall?"#a84124":"#327555")+
    repeat(22,i=>group((i*67)%480,170+i*7%30,.45+i%3*.21,leaf,i*31))+
    repeat(9,i=>group(i%2?79+(i*41)%103:400-(i*69)%111,39+(i*71)%109,.7,leaf,35*i));
}
function spooky(night:boolean) {
  const plum=night?"#180e2b":"#3b214e";
  const pumpkin=dot(-9,0,13,"#dc491b")+dot(9,0,13,"#dc491b")+dot(0,0,16,"#ff8514")+
    line("M0 -15Q0 -21 5 -22","#547339",4)+path("M-13 -2L-7 -8 -4 -2ZM13 -2L7 -8 4 -2ZM-12 3L-5 6 -3 3 1 7 6 4 12 3Q0 20 -12 3","#fff09a");
  const tower=path("M-13 0V-46H-20L0 -83 19 -46H13V0Z",plum)+path("M-7 -35H-2V-23H-7ZM3 -35H8V-23H3ZM-3 -12H3V0H-3","#ffbc47");
  const bat=path("M0 -2Q7 -10 19 -6Q10 -3 11 3Q5 1 0 8Q-3 2 -10 4Q-10 -2 -19 -5Q-7 -10 0 -2",plum);
  return sun(398,73,40,"#ffca67")+hills("#805087")+group(46,149,1.45,tower)+group(78,150,1,tower)+group(12,154,.83,tower)+
    path("M0 140Q71 126 131 159T314 167T480 140V200H0",plum)+
    group(397,69,1.25,bat,-12)+group(441,89,.7,bat,21)+group(344,44,.68,bat,17)+group(108,74,.74,bat,-18)+
    group(437,159,1.63,pumpkin,6)+group(395,177,.95,pumpkin,-10)+group(59,178,.88,pumpkin,8);
}
function love(night:boolean) {
  const heart=path("M0 24C-44 -4 -17 -30 0 -13C17 -30 44 -4 0 24","#eb305b")+line("M-16 -4Q-15 -11 -9 -11","#ffacbb",3);
  const balloon=line("M0 23Q-5 46 6 63T4 115","#ad5364",1.4)+heart;
  const letter=path("M-42 -26H42V26H-42Z","#ffd8c9")+path("M-42 26L0 -4 42 26","#ffefd8")+
    path("M-42 -26H42L0 9Z","#fffaf2")+group(0,5,.49,heart);
  return group(335,74,.86,cloud)+group(111,88,.77,cloud)+hills(night?"#8f345d":"#ff92ad")+
    group(42,59,1.42,balloon,-11)+group(104,94,.77,balloon,18)+group(415,65,.8,heart,14)+
    path("M0 176Q90 120 237 173T480 152V200H0",night?"#b94a74":"#f57295")+
    group(415,145,1.23,letter,-13)+group(362,116,.43,heart,-19)+group(454,84,.45,heart,22);
}

/* All-year Pro scenes (theme.ts `scene`). The two indoor ones paint their own wall over the sky. */
function library(night:boolean) {
  const wall=night?"#2b1e15":"#ecdcc4", wood=night?"#5a3822":"#8a5a36", deep=night?"#2a190f":"#5e3a22";
  const books=night?["#7d3a30","#2d5550","#a57e35","#3a4670","#6b4428","#94573f","#4d6834"]:["#a8412f","#2f6e64","#d4a23f","#45589a","#8a552d","#c47652","#62873c"];
  const shelf=(x0:number,w:number)=>path(`M${x0} 18H${x0+w}V176H${x0}Z`,deep)+
    [44,90,136].map((y,r)=>{
      let x=x0+5, out="";
      for (let i=0; x<x0+w-12; i++) {
        const bw=7+(i*5+r*3)%6, bh=24+(i*7+r*11)%12, lean=(i+r)%9===4;
        out+=lean?group(x+bw/2,y,1,path(`M${-bw/2} 0V${-bh}H${bw/2}V0Z`,books[(i+r*2)%7]),-12):path(`M${x} ${y}V${y-bh}H${x+bw}V${y}Z`,books[(i+r*2)%7])+line(`M${x+2} ${y-bh+5}H${x+bw-2}`,"#ffffff40",1.2);
        x+=bw+(lean?5:1);
      }
      return out+path(`M${x0-4} ${y}H${x0+w+4}V${y+6}H${x0-4}Z`,wood);
    }).join("");
  const glow=night?"#ffd27a":"#fff1c4";
  const lamp=dot(0,-92,night?46:30,glow+(night?"30":"40"))+dot(0,-92,night?24:16,glow+"55")+
    line("M0 0V-84",deep,3)+path("M-16 -82L-9 -104H9L16 -82Z",night?"#c9873a":"#2f6e64")+path("M-12 0H12V4H-12Z",deep);
  return path("M0 0H480V200H0Z",wall)+repeat(8,i=>line(`M${60*i+30} 0V200`,night?"#ffffff08":"#5e3a2210",14))+
    shelf(4,128)+shelf(348,128)+group(160,176,1,lamp)+
    path("M0 176H480V200H0Z",night?"#3a2617":"#b98a5c")+path("M110 186H370L350 200H130Z",night?"#6b2f2a":"#a8412f")+
    group(316,176,1,path("M-14 0V-22H14V0Z",wood)+path("M-10 -22V-30H10V-22Z",books[3])+path("M-8 -30V-36H8V-30Z",books[2]));
}
function nightSky(night:boolean) {
  const moonC=night?"#fff4c7":"#fffbe8";
  const tent=path("M-26 0L0 -36 26 0Z",night?"#c85a3c":"#e86f4a")+path("M-6 0L0 -12 6 0Z",night?"#ffcf6e":"#5a2e2a");
  const scope=line("M0 0L-8 -22M0 0L8 -22M0 0V-20",night?"#c9cde8":"#2d3366",2)+group(0,-24,1,path("M-14 -4H14V4H-14Z",night?"#d8dbf2":"#3d47b8"),-28);
  return repeat(24,i=>group((i*131+40)%480,(i*i*17+11)%110,.35+i%3*.2,star))+
    sun(404,58,18,moonC)+dot(412,52,15,night?"#2a3070":"#c3c8ee")+
    line("M70 36l46 16",night?"#fff7d0cc":"#ffffffcc",1.5)+
    path("M0 128Q90 92 186 124T360 120Q420 98 480 112V200H0Z",night?"#272c63":"#7d86c8")+
    path("M0 152Q120 120 240 150T480 142V200H0Z",night?"#1a1d45":"#5862a8")+
    group(70,148,1,tent)+group(418,146,1,scope)+
    path("M0 176Q140 160 260 180T480 170V200H0Z",night?"#11132f":"#3f4888")+
    repeat(14,i=>dot((i*67+15)%480,(i*29+170)%200,1.2,night?"#fff3b0aa":"#ffffff66"));
}
function cafe(night:boolean) {
  const wall=night?"#2d211b":"#f0e2d2", frame=night?"#5a3a2a":"#8f5a3c", wood=night?"#4a2e20":"#9c6a46";
  const cup=path("M-14 -22H14L11 0H-11Z","#fffaf2")+line("M14 -17Q24 -14 12 -6","#fffaf2",3)+
    path("M-20 0H20Q16 5 0 5Q-16 5 -20 0","#efe3d2")+path("M-12 -21H12V-18H-12Z",night?"#7a4128":"#8a4a2c")+
    line("M-5 -28Q-9 -36 -4 -44M5 -28Q1 -36 6 -46","#ffffff99",2);
  const plant=path("M-12 0L-14 -18H14L12 0Z","#c47652")+repeat(7,i=>group(0,-18,1,path("M0 0Q-5 -14 0 -26Q5 -14 0 0",night?"#3f7a52":"#4f9a5e"),-60+i*20));
  const pend=line("M0 0V38",night?"#c8b8a8":"#5e3a22",1.5)+path("M-16 54L-10 38H10L16 54Z",night?"#e39b6e":"#2f5e57")+dot(0,58,night?30:0,"#ffd27a33")+dot(0,56,4,"#fff1c4");
  return path("M0 0H480V200H0ZM22 18H160V128H22Z",wall).replace("<path","<path fill-rule=\"evenodd\"")+
    line("M22 18H160V128H22Z",frame,6)+line("M91 18V128M22 72H160",frame,4)+
    path("M14 128H168V136H14Z",wood)+group(46,128,1,plant)+
    group(430,0,1,pend)+group(372,0,.8,pend)+
    path("M300 150H480V160H300Z",wood)+line("M320 160V200M460 160V200",wood,5)+group(410,150,1,cup)+
    group(352,150,.6,path("M-16 0H16V-6H-16Z","#d4a23f")+path("M-12 -6H12V-10H-12Z","#a8412f"))+
    path("M0 186H480V200H0Z",night?"#22170f":"#c9a27e");
}

const scenes: Record<string, [string,string,string,string,(dark:boolean)=>string]> = {
  christmas:["#76c2bf","#faebcd","#092339","#29716c",d=>snow(d,true)],
  winter:["#87c9fa","#ffe4db","#0d1951","#42baca",d=>snow(d,false)],
  summer:["#45cefb","#fff0ac","#33396f","#fc7961",beach],
  fall:["#ffc17d","#ffedbc","#55203c","#ef883f",d=>orchard(d,true)],
  spring:["#95dffa","#fff2d9","#162c54","#be7fa8",d=>orchard(d,false)],
  halloween:["#8965bd","#ffac59","#1c103c","#893f8e",spooky],
  valentine:["#ffaac8","#fff1d7","#56163d","#dd6483",love],
  library:["#ecdcc4","#ecdcc4","#2b1e15","#2b1e15",library],
  stars:["#9fb2ee","#f6dbe9","#090d2e","#3b3f8c",nightSky],
  cafe:["#a9d8f2","#fdeccf","#0f1838","#5a3f6e",cafe]
};
const cache = new Map<string,string>();
export function seasonArt(id:string, dark:boolean) {
  const key=id+(dark?"-night":"-day");
  if (!cache.has(key)) {
    const [day,horizon,night,dusk,draw]=scenes[id];
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 200" preserveAspectRatio="none">
      <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${dark?night:day}"/><stop offset=".72" stop-color="${dark?dusk:horizon}"/></linearGradient></defs>
      <rect width="480" height="200" fill="url(#sky)"/>${dark?stars:""}${draw(dark)}</svg>`;
    cache.set(key,`url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  }
  return cache.get(key)!;
}
