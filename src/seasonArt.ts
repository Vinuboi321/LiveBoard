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

/* All-year scenes. Leave the centre open for the dial, with a focal point on each side. */
function library(night:boolean) {
  const oak=night?"#704338":"#a95c35", walnut=night?"#271827":"#583031", brass=night?"#efad5b":"#cf863e";
  const cloth=night?["#994334","#317268","#c68740","#475382","#843548"]:["#c35740","#297265","#e3a34d","#476491","#934152"];
  const shelves=(x:number,w:number)=>group(x,0,1,path(`M0 0H${w}V171H0Z`,walnut)+
    repeat(4,r=>group(0,38+42*r,1,repeat(Math.floor(w/12),i=>{
      const h=24+(7*i+3*r)%13;
      return group(2+i*12,0,1,path(`M0 0V-${h}H10V0Z`,cloth[(i*3+r)%5])+
        line(`M2 ${5-h}h6M2 -5h6`,"#ffda8877",1.6)+path(`M0 0V-${h}H2V0Z`,"#ffffff20"));
    })+path(`M0 0H${w}V6H0Z`,oak)+line(`M0 0H${w}`,brass,2))));
  const lamp=dot(0,-66,62,"#ffcf681f")+dot(0,-66,45,"#ffcf6833")+
    path("M-31 -64H31L59 0H-59Z",night?"#ffc44c55":"#fff1b955")+
    line("M0 0V-66M-18 0Q0 -9 18 0",walnut,9)+line("M0 0V-66M-18 0Q0 -9 18 0",brass,5)+line("M22 -66V-38",brass,1.5)+dot(22,-37,3,brass)+
    path("M-36 -65Q-36 -92 -19 -92H19Q36 -92 36 -65Z",night?"#209578":"#116454")+
    line("M-25 -82Q-23 -87 -16 -87H7","#91f4c2aa",3)+line("M-34 -65H34","#fff3af",5);
  return (night?sun(262,49,12,"#fff0bd"):group(193,68,.8,cloud))+
    hills(night?"#34526a":"#8db192")+line("M169 164V84a71 71 0 0 1 142 0V164M240 13V160M169 83H311",oak,8)+
    shelves(0,156)+shelves(324,156)+path("M0 158H480V200H0Z",oak)+path("M0 188H480V200H0Z",walnut)+
    group(414,167,1,lamp)+group(76,172,1,
      path("M-62 -7L-2 -1 62 -7 66 6 0 12 -66 6Z","#194f49")+
      path("M-59 -13Q-22 -20 0 -5Q22 -20 59 -13L63 2 0 9 -63 2Z",night?"#dfb882":"#fff4ce")+
      path("M0 -5Q22 -20 59 -13L63 2 0 9Z",night?"#ffe2a8":"#fffbee")+
      path("M20 -4L30 -5 35 17 29 13 25 18Z","#cb423c"));
}

function nightSky(night:boolean) {
  const near=night?"#101433":"#394280", far=night?"#34397a":"#8684cb", gold="#ffebaa";
  const pine=path("M0 -52L-10 -27H-6L-15 -12H-10L-20 0H20L10 -12H15L6 -27H10Z",near);
  const moon=dot(0,0,42,"#fffade20")+dot(0,0,33,"#fffade28")+
    path("M9 -24A26 26 0 1 0 24 10A23 23 0 0 1 9 -24","#fff7ce");
  return group(380,57,1,moon)+repeat(28,i=>group((i*131+40)%480,(i*i*17+11)%98,.4+i%3*.23,star))+
    path("M146 12L69 60 73 61Z","#fffbd7cc")+group(70,60,1.7,star)+
    path("M0 120L47 95 81 109 154 65 216 115 281 89 319 109 388 81 480 120V200H0Z",far)+
    path("M120 86L154 65 185 90 159 81 150 87 148 78Z","#ffe8e599")+
    path("M0 114Q72 85 189 133L289 129Q400 94 480 99V200H0Z",night?"#202557":"#575aa2")+
    path("M0 131Q162 138 480 125V200H0Z",night?"#424583":"#a19edc")+
    repeat(9,i=>line(`M${358-5*i+(i*13)%17} ${132+i*7}h${12+i%4*8}`,"#fff0bc88",2))+
    path("M0 112Q160 130 206 200H0ZM480 117Q398 122 337 200H480Z",near)+
    group(12,146,1.6,pine)+group(135,157,.88,pine)+group(462,146,1.7,pine)+group(426,157,1.12,pine)+
    group(79,168,1,dot(0,-14,35,"#ffb34a1a")+path("M-50 0L-18 -47H17L47 0Z","#df6249")+
      path("M-50 0L-18 -47 11 0Z","#ffba52")+path("M-36 0L-18 -38 -5 0Z",gold)+
      line("M-18 -47L-65 0M17 -47L58 0","#eff1ffc9",1.5))+
    repeat(13,i=>dot((i*67+15)%480,175+(i*29)%25,1.3,gold));
}

function cafe(night:boolean) {
  const frame=night?"#472734":"#93503a", wood=night?"#77433e":"#c97e54", cream="#fff2da";
  const plant=path("M-20 0L-25 -32H25L20 0Z","#c95639")+line("M-25 -32H25","#ed9561",6)+
    repeat(7,i=>group(0,-35,1,path("M0 0Q-20 -28 0 -53Q16 -22 0 0",i%2?"#256456":"#469679"),-69+i*23));
  const cup=path("M-49 0H49Q45 10 0 10Q-45 10 -49 0",cream)+
    line("M30 -32C59 -41 56 -7 20 -10",cream,7)+path("M-34 -40H34Q34 3 0 3Q-34 3 -34 -40",cream)+
    path("M-34 -40Q0 -54 34 -40Q0 -26 -34 -40","#e6b996")+
    path("M-29 -39Q0 -49 29 -39Q0 -31 -29 -39","#87452c")+
    line("M-10 -51C-27 -68 2 -70 -9 -88M9 -55C-2 -69 23 -76 10 -98","#fff9ebbb",4);
  return (night?sun(109,66,14,"#fff6c2"):group(58,83,1,cloud)+group(346,69,.8,cloud))+
    repeat(12,i=>group(i*41,148-(i*13)%23,1,
      path("M0 24V-28L21 -44 41 -28V24Z",night?(i%2?"#393356":"#2a294b"):(i%2?"#ba7880":"#cb8b72"))+
      repeat(3,j=>path(`M${5+j*12} -22h7v12h-7Z`,night?"#ffda85":"#ffe5b8"))))+
    line("M0 144H480M142 0V144M338 0V144M240 0V144",frame,9)+
    repeat(16,i=>group(30*i,0,1,path("M0 0H30V30a15 15 0 0 1 -30 0Z",i%2?(night?"#dfad85":cream):"#c54d3e")))+
    path("M0 148H480V200H0Z",wood)+path("M0 183H480V200H0Z",frame)+
    group(61,162,1,plant)+group(402,162,1,cup)+
    group(116,171,1,path("M-20 0H28V-11H-20Z","#305563")+path("M-14 -11H36V-21H-14Z","#f1b245")+
      line("M-16 -5H19M-10 -16H30",cream,4));
}

function aurora(night:boolean) {
  const band=(y:number,c:string,o:string)=>path(`M-10 ${y}Q80 ${y-40} 170 ${y-6}T340 ${y-14}T490 ${y-30}V${y+26}Q400 ${y+4} 330 ${y+18}T160 ${y+22}T-10 ${y+40}Z`,c+o);
  return band(40,"#5fe3b5",night?"88":"55")+band(62,"#a08cf0",night?"66":"40")+band(28,"#4db3d6",night?"55":"33")+
    path("M0 132L60 92 96 118 150 80 214 130 300 110 360 72 420 104 480 86V200H0Z",night?"#1d3346":"#8fb3c6")+
    path("M48 100L60 92 72 101 64 98ZM348 80L360 72 374 82 362 79Z","#f4fbff")+
    path("M0 150Q120 132 240 152T480 146V200H0Z",night?"#dfeef5":"#f6fbfd")+
    repeat(14,i=>fir(i<7?i*20+6:480-(i-7)*20-6,168+(i*7)%10,.5+i%3*.12,night?"#123a34":"#2f6e5e"))+
    path("M0 180Q140 170 260 186T480 178V200H0Z",night?"#c9dde8":"#eaf3f8");
}
function deepSea(night:boolean) {
  const kelp=(x:number,h:number,c:string)=>line(`M${x} 200Q${x-14} ${200-h/3} ${x+4} ${200-h*2/3}T${x-2} ${200-h}`,c,5);
  const coral=(x:number,c:string)=>group(x,190,1,line("M0 0V-26M0 -14L-10 -26M0 -18L9 -30M-10 -26L-14 -34M9 -30L14 -36",c,4));
  const fish=(x:number,y:number,s:number,c:string)=>group(x,y,s,path("M0 0Q10 -7 20 0Q10 7 0 0ZM20 0L27 -5V5Z",c));
  return repeat(5,i=>path(`M${60+i*90} 0L${40+i*90} 200H${70+i*90}L${90+i*90} 0Z`,night?"#ffffff08":"#ffffff20"))+
    repeat(12,i=>dot((i*53+20)%480,(i*37)%170+10,1.5+i%3,"#ffffff55"))+
    fish(380,70,1,night?"#ff9a7e":"#ff8a6b")+fish(412,86,.7,"#ffd166")+fish(70,60,.8,night?"#4fc9b6":"#3bb3a2")+
    path("M0 180Q120 164 240 182T480 176V200H0Z",night?"#2a3a4a":"#e8d7b4")+
    kelp(24,120,night?"#1f6b4a":"#2f8f5e")+kelp(46,90,night?"#2a7d55":"#3fa66b")+kelp(450,130,night?"#1f6b4a":"#2f8f5e")+
    coral(96,"#ff7a8a")+coral(130,"#ffb05e")+coral(360,"#ff7a8a")+coral(404,"#b98cf0");
}
function dunes(night:boolean) {
  return sun(night?96:400,night?50:60,night?16:24,night?"#fff3cf":"#fff1b0")+
    path("M0 130Q100 96 210 128T420 116Q460 108 480 112V200H0Z",night?"#6a4a3a":"#e8b77a")+
    path("M0 152Q90 120 190 150T380 140Q440 126 480 136V200H0Z",night?"#8a5e42":"#f0c68a")+
    line("M190 150Q260 118 380 140",night?"#b07a52":"#fbe0b0",2)+
    path("M0 178Q130 160 250 180T480 172V200H0Z",night?"#a36e4a":"#f6d39c")+
    group(56,170,1,line("M0 0V-40M0 -26Q-12 -26 -12 -36M0 -18Q10 -18 10 -30",night?"#3e5a3a":"#5a8a4e",6))+
    group(430,160,.8,line("M0 0V-40M0 -26Q-12 -26 -12 -36M0 -18Q10 -18 10 -30",night?"#3e5a3a":"#5a8a4e",6));
}
function city(night:boolean) {
  const lit=night?"#ffd27a":"#cfe3f5", wall=night?"#1c1e3a":"#7d86b0", wall2=night?"#272a4e":"#9aa3c8";
  const tower=(x:number,w:number,h:number,c:string,k:number)=>path(`M${x} 200V${200-h}H${x+w}V200Z`,c)+
    repeat(Math.floor((h-14)/12)*Math.floor((w-6)/9),i=>{ const cols=Math.floor((w-6)/9), r=Math.floor(i/cols), cI=i%cols; return (i*7+k)%3?"":path(`M${x+5+cI*9} ${200-h+8+r*12}h5v6h-5Z`,lit); });
  return sun(night?410:90,night?46:50,night?14:20,night?"#f6f2ff":"#fff2c4")+
    tower(0,40,120,wall2,1)+tower(36,30,90,wall,2)+tower(64,44,140,wall2,3)+tower(104,34,100,wall,4)+tower(136,26,70,wall2,5)+
    tower(320,30,80,wall2,6)+tower(346,42,130,wall,7)+tower(384,36,104,wall2,8)+tower(416,30,150,wall,9)+tower(442,38,96,wall2,10)+
    path("M0 190H480V200H0Z",night?"#11122a":"#5b6390");
}
function rainforest(night:boolean) {
  const leaf=(c:string)=>path("M0 0Q14 -20 0 -44Q-14 -20 0 0",c);
  const fern=(x:number,y:number,s:number,c:string)=>group(x,y,s,repeat(7,i=>group(0,0,1,leaf(c),-75+i*25)));
  const g1=night?"#0f3a24":"#2f7a46", g2=night?"#17502f":"#3f9a5a", g3=night?"#226b3e":"#5bb873";
  return repeat(4,i=>path(`M${-20+i*160} 120Q${60+i*160} 80 ${140+i*160} 120Z`,"#ffffff"+(night?"10":"30")))+
    path("M0 0H480V26Q400 50 330 30T180 40T0 24Z",g1)+
    line("M70 0Q60 60 78 120",g1,3)+line("M420 0Q432 70 412 130",g1,3)+group(78,120,.6,leaf(g3))+group(412,130,.6,leaf(g3))+
    path("M0 160Q120 140 240 162T480 156V200H0Z",g1)+
    fern(30,190,1.3,g2)+fern(110,196,1,g3)+fern(450,190,1.4,g2)+fern(380,198,1,g3)+
    group(140,150,.5,dot(0,0,6,"#e06a5e")+dot(8,4,5,"#ebc255"));
}
function lake(night:boolean) {
  const peaks=night?"#2c4256":"#7f9cb4", snowC=night?"#c8d8e6":"#ffffff";
  return sun(night?400:96,night?48:54,night?14:20,night?"#f4f6ff":"#fff4c8")+
    path("M0 120L70 50 120 96 180 40 260 118 330 60 390 100 440 54 480 90V130H0Z",peaks)+
    path("M58 62L70 50 84 63 72 60ZM168 52L180 40 196 56 182 52ZM320 70L330 60 342 72 332 69ZM430 64L440 54 452 66 441 62Z",snowC)+
    repeat(10,i=>fir(i<5?i*24+8:480-(i-5)*24-8,132,.45+i%3*.08,night?"#16303a":"#2e5a52"))+
    path("M0 132H480V200H0Z",night?"#1c3448":"#8ec0d8")+
    path("M0 132L70 196 120 152 180 200 260 134 330 192 390 156 440 198 480 160V132Z",(night?"#2c4256":"#7f9cb4")+"55")+
    repeat(9,i=>line(`M${20+i*52} ${150+(i*13)%40}h${18+i%3*8}`,"#ffffff66",1.5))+
    group(250,170,1,path("M-22 0H22L16 7H-16Z",night?"#6a4a3a":"#9c6a46")+line("M0 0V-18",night?"#c8b8a8":"#5e3a22",1.5));
}
function orbit(night:boolean) {
  const planet=night?"#2d5fb8":"#5d8fe0";
  const station=line("M-60 0H60",night?"#c8d0ff":"#3d4680",3)+path("M-80 -12H-60V12H-80ZM60 -12H80V12H60Z",night?"#5d85f0":"#3156c8")+
    repeat(4,i=>line(`M${-78+i*5} -12V12M${62+i*5} -12V12`,"#ffffff55",1))+path("M-14 -10H14V10H-14Z",night?"#e6e9ff":"#f2f4ff")+dot(0,0,4,"#f0a050");
  return repeat(30,i=>group((i*113+30)%480,(i*i*13+7)%150,.25+i%3*.15,star))+
    dot(240,440,300,planet)+dot(240,440,300,"none")+path("M-60 200Q240 110 540 200Z",(night?"#6fd6ff":"#bfe6ff")+"44")+
    path("M120 200Q180 170 260 178Q320 184 360 200Z",night?"#3b8a5a":"#5fb07a")+
    group(400,60,.7,station,-14)+group(70,90,.5,dot(0,0,12,"#c9cde8")+dot(-4,-3,3,"#9aa0c8"));
}

const scenes: Record<string, [string,string,string,string,(dark:boolean)=>string]> = {
  christmas:["#76c2bf","#faebcd","#092339","#29716c",d=>snow(d,true)],
  winter:["#87c9fa","#ffe4db","#0d1951","#42baca",d=>snow(d,false)],
  summer:["#45cefb","#fff0ac","#33396f","#fc7961",beach],
  fall:["#ffc17d","#ffedbc","#55203c","#ef883f",d=>orchard(d,true)],
  spring:["#95dffa","#fff2d9","#162c54","#be7fa8",d=>orchard(d,false)],
  halloween:["#8965bd","#ffac59","#1c103c","#893f8e",spooky],
  valentine:["#ffaac8","#fff1d7","#56163d","#dd6483",love],
  library:["#80c9d4","#ffdda1","#182348","#756599",library],
  stars:["#637cdb","#ffc6ae","#090d2e","#7258aa",nightSky],
  cafe:["#61bfc8","#ffdfb0","#191b44","#ab6080",cafe],
  aurora:["#9fc8e6","#e8f4f6","#04101e","#123a4a",aurora],
  deepsea:["#5cc3e0","#1f7fa8","#0a3550","#04121e",deepSea],
  dunes:["#8fcdf0","#ffe7bf","#1a1838","#6a3f4a",dunes],
  city:["#a8c4ef","#f6d8e2","#0a0b22","#3a2a5c",city],
  rainforest:["#b8e2c8","#e8f6e4","#06140c","#163a26",rainforest],
  lake:["#9fd0f2","#eaf4fa","#0a1424","#2a4a66",lake],
  orbit:["#1a2350","#3a4a8a","#03040f","#121a3c",orbit]
};
const starless = new Set(["deepsea","rainforest"]); // no open sky to see stars through
const cache = new Map<string,string>();
export function seasonArt(id:string, dark:boolean) {
  const key=id+(dark?"-night":"-day");
  if (!cache.has(key)) {
    const [day,horizon,night,dusk,draw]=scenes[id];
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 200" preserveAspectRatio="none">
      <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${dark?night:day}"/><stop offset=".72" stop-color="${dark?dusk:horizon}"/></linearGradient></defs>
      <rect width="480" height="200" fill="url(#sky)"/>${dark&&!starless.has(id)?stars:""}${draw(dark)}</svg>`;
    cache.set(key,`url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  }
  return cache.get(key)!;
}
