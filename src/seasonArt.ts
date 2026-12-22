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
  const snow=night?"#a3d5ef":"#f4ffff", shade=night?"#21345c":"#5986ab";
  const ribbon=(d:string,c:string)=>line(d,c+"25",39)+line(d,c+"55",21)+line(d,c,5);
  return ribbon("M-10 79Q54 -1 147 48T302 51T495 24",night?"#56efb4":"#a2ffe1")+
    ribbon("M-10 94Q92 8 205 78T376 66T499 56",night?"#ac8aff":"#d8bbff")+
    repeat(46,i=>line(`M${i*11} ${51-25*Math.sin(i/4)}l-8 -46`,"#dbfffb26",5))+
    path("M0 120L65 70 103 104 175 62 237 121 289 101 338 126 401 84 480 133V200H0Z",shade)+
    path("M0 120L65 70 103 104 66 87 48 108 52 91ZM103 104L175 62 220 106 176 80 162 96 157 86ZM338 126L401 84 480 133 403 101 384 116 389 104Z",snow)+
    path("M0 130Q87 102 218 149T480 116V200H0Z",night?"#4875a1":"#a2cfe6")+
    path("M0 139Q99 177 240 151T480 144V200H0Z",snow)+
    repeat(6,i=>fir([9,44,112,361,427,466][i],176-i%3*8,[1.45,1,.63,.74,1.16,1.65][i],night?"#122342":"#255373"))+
    path("M0 166Q66 163 147 185T340 179T480 169V200H0Z",night?"#699ccb":"#ceeef9");
}

function deepSea(night:boolean) {
  const reef=night?"#081733":"#064666", coral=night?"#ff7998":"#ff6958";
  const fish=path("M-15 0L-27 -10V10ZM-16 0Q0 -20 20 0Q0 20 -16 0",night?"#85f9fa":"#ffcd55")+
    line("M-4 -6Q1 0 -4 6","#fffbe0",4)+dot(10,-1,2,reef);
  const branch=line("M0 0Q6 -30 0 -62M2 -17Q-22 -23 -19 -42M3 -32Q21 -38 19 -55M-17 -29L-30 -36M17 -42L30 -48",coral,7);
  const kelp=path("M0 0C-32 -42 15 -65 -8 -119C33 -75 -10 -52 0 0",night?"#16a594":"#198f78");
  return repeat(5,i=>group(45+i*97,0,1,path("M0 0H30L-30 160H-115Z","#ccffff19")))+
    repeat(18,i=>dot((i*83)%480,18+i*39%140,1+i%4,"#b8ffff66"))+
    repeat(6,i=>group([56,103,77,333,379,413][i],[49,70,91,64,93,60][i],.54+i%3*.19,fish,-9))+
    hills(night?"#0a3854":"#116b88")+
    repeat(7,i=>group([6,22,39,126,360,447,470][i],181,.6+i%4*.18,kelp,i%2?9:-12))+
    group(81,180,.84,branch)+group(402,176,1,branch)+group(438,166,.56,branch)+
    path("M0 149Q53 175 126 171T247 193Q300 174 391 167T480 145V200H0Z",reef)+
    repeat(12,i=>dot(i*43,184+i%3*6,3+i%4,night?"#51d7d5":"#3aa5ab"));
}

function dunes(night:boolean) {
  const palm=night?"#211a38":"#5e3031";
  const tree=path("M-6 0Q13 -40 0 -77Q19 -45 5 0Z",palm)+
    repeat(7,i=>group(0,-74,1,path("M0 0Q9 -34 44 -14Q27 -16 22 -9L20 -15Q9 -10 0 0",palm),i*29-172));
  return sun(392,77,night?19:31,night?"#fff5c9":"#ffed9f")+
    (night?group(89,45,1.4,star):group(128,63,1,bird)+group(155,56,.74,bird))+
    path("M0 106Q124 143 247 91Q369 131 480 100V200H0Z",night?"#915067":"#ffc573")+
    path("M0 94Q77 81 221 151Q324 115 410 104L480 127V200H0Z",night?"#c37677":"#ec914b")+
    path("M0 94Q83 99 97 149L0 179ZM410 104Q338 129 343 172L233 151Z",night?"#6a365d":"#c45937")+
    path("M0 161Q119 119 205 158T480 126V200H0Z",night?"#633154":"#d66839")+
    group(50,163,1,tree,-11)+group(88,166,.65,tree,9)+
    path("M0 151Q86 155 159 185Q329 146 480 165V200H0Z",night?"#372344":"#a03f31")+
    repeat(5,i=>line(`M${300+i*21} ${180+i*3}q54 -14 99 -8`,"#ffd4a84d",2));
}

function city(night:boolean) {
  const tower=(x:number,h:number,c:string)=>group(x,155,1,path(`M0 0V-${h}H34V0Z`,c)+
    path(`M25 0V-${h}H34V0Z`,"#180d433d")+
    repeat(Math.floor((h-3)/10)*3,i=>path(`M${4+i%3*10} ${-9-Math.floor(i/3)*10}h5v5h-5Z`,
      (i*17+x)%7<3?(night?"#ffce71":"#fff1b7"):"#a9d4ff66")));
  return (night?sun(365,39,16,"#ffeed4"):sun(116,74,28,"#ffdf95"))+
    repeat(16,i=>tower(i*31,29+i*41%65,night?"#483974":"#9a82bd"))+
    line("M55 80V18M402 78V30",night?"#ccc2fa":"#473d78",3)+dot(55,18,3,"#ff594d")+
    path("M43 61V43L55 28 68 43V61ZM393 68V48H411V68Z",night?"#a35cb6":"#634890")+
    repeat(14,i=>tower(i*35,[71,100,62,34,68,45,35,55,39,48,65,91,58,76][i],night?"#1d1a45":"#4e497f"))+
    path("M0 155H480V200H0Z",night?"#322760":"#786fa9")+
    repeat(42,i=>line(`M${i*71%480} ${159+i*17%40}h${5+i%5*3}`,i%3?"#ffbb7aa6":"#ff85c1aa",2.5))+
    line("M0 155H480",night?"#fd947f":"#ffc39a",3);
}

function rainforest(night:boolean) {
  const leaf=night?"#146756":"#348947", deep=night?"#062338":"#12564c";
  const fern=line("M0 0Q-10 -45 7 -87",leaf,3)+repeat(8,i=>group(i<4?-3:i*2-9,-i*10-8,1-i*.07,
    path("M0 0Q-27 1 -32 -22Q-12 -20 0 0Q12 -22 33 -23Q24 -3 0 0",leaf)));
  const vine=line("M0 0Q-16 39 3 87",deep,3)+repeat(5,i=>group(-6,18+i*15,.9,path("M0 0Q-19 -6 -22 18Q-6 16 0 0",deep),i%2?0:-92));
  return sun(357,51,20,night?"#daffe7":"#fff6b2")+
    repeat(14,i=>dot(i*39,128-i*29%39,39,night?"#21556a":"#83bb83"))+
    path("M0 126Q107 96 217 120T480 105V180H0Z","#eaffed42")+
    repeat(16,i=>dot(i*33,169-i*17%42,33,night?"#10394a":"#429471"))+
    repeat(6,i=>group([12,54,110,372,425,466][i],-4,.66+i%3*.25,vine))+
    hills(deep)+group(42,195,1.27,fern,23)+group(95,202,.89,fern,47)+group(439,196,1.26,fern,-32)+group(474,195,.81,fern,-5)+
    repeat(12,i=>sun((i*101+13)%480,113+i*31%76,2.5,night?"#e5ff72":"#ffb744"));
}

function lake(night:boolean) {
  const ridge=night?"#283961":"#597f9a", snow=night?"#a6ccee":"#fff9e7";
  const peak=path("M-101 0L0 -101 111 0Z",ridge)+path("M0 -101L111 0H37Z","#14275055")+
    path("M-47 -54L0 -101 46 -59 12 -70 3 -57 -12 -78 -14 -65Z",snow);
  return sun(367,49,19,night?"#fffbd9":"#ffdd93")+
    group(229,128,.87,peak)+group(89,131,1.04,peak)+group(408,131,.76,peak)+
    path("M0 119H480V200H0Z",night?"#16506c":"#4da9b7")+
    path("M0 119H180L89 178ZM345 119H480L410 164Z",ridge+"99")+
    repeat(22,i=>line(`M${i*103%480} ${124+i*21%74}h${10+i%6*4}`,"#cbffff80",2))+
    repeat(5,i=>fir([8,35,60,450,473][i],143,[1.33,.94,.65,.71,1.19][i],night?"#102544":"#205355"))+
    path("M0 136L102 148 0 155ZM480 139L412 146 480 150Z",night?"#101d38":"#174c55")+
    group(367,170,1,path("M-34 -7H34L21 4H-20Z","#a83e30")+line("M0 -8V-61","#493851",2)+
      path("M-3 -59V-11H-33Z",snow)+path("M3 -53L27 -13H3Z","#ffad56")+line("M-28 8H25","#ffedd7",2));
}

function orbit(night:boolean) {
  const panel=path("M-25 -13H25V13H-25Z","#f3bc6d")+path("M-23 -11H23V11H-23Z","#3144a0")+
    line("M-12 -11V11M0 -11V11M12 -11V11M-23 0H23","#90a8ff",1.5);
  const station=line("M-46 0H46M0 -18V18","#e3e6fe",8)+group(-45,0,1,panel)+group(45,0,1,panel)+
    path("M-17 -10H17V10H-17Z","#fcf5ec")+line("M-12 -10V10M12 -10V10","#fa784a",4)+
    dot(0,0,7,"#91b2da")+dot(0,0,4,"#203775");
  return repeat(24,i=>group((i*131+15)%480,(i*i*17+11)%130,.48+i%3*.28,star))+
    group(73,68,1,dot(0,0,34,"#ffffff20")+dot(0,0,29,"#e7dffd")+dot(-11,-9,7,"#bcb5e0")+dot(12,11,10,"#cfc5e6")+
      dot(13,-12,4,"#bcb5e0"))+
    group(390,74,1.04,station,-21)+
    path("M-10 186Q240 34 490 186V200H-10Z",night?"#163b91":"#277cde")+
    line("M-10 186Q240 34 490 186","#64e7ff55",14)+line("M-10 186Q240 34 490 186","#b0f6ff",4)+
    path("M56 162Q86 142 163 132L178 144 131 157 145 170 107 200H78L99 178ZM310 139L351 132 412 157 379 166 372 191 340 173Z",night?"#267c98":"#45c9ad")+
    line("M4 195Q61 162 118 165M133 180Q200 134 292 146M334 154Q377 159 462 192","#e5f8ff99",5);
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
  aurora:["#468ebd","#bceadf","#04101e","#123a4a",aurora],
  deepsea:["#5cc3e0","#1f7fa8","#0a3550","#04121e",deepSea],
  dunes:["#70c3dc","#ffe7bf","#1a1838","#6a3f4a",dunes],
  city:["#8c99df","#ffa988","#0a0b22","#3a2a5c",city],
  rainforest:["#b8e2c8","#e8f6e4","#112748","#327f6a",rainforest],
  lake:["#9fd0f2","#eaf4fa","#0a1424","#2a4a66",lake],
  orbit:["#29347d","#846cc4","#03040f","#121a3c",orbit]
};
const starless = new Set(["deepsea","rainforest"]); // no open sky to see stars through
/** Whether a theme has a drawn scene (the other holidays draw a line pattern on the desk instead). */
export const hasSeasonArt = (id: string) => id in scenes;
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
