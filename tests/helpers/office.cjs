/* Makes PowerPoint and Word files for the import tests: a small zip writer, and decks and documents built from the same
   XML that Office writes. Nobody's lecture is used. */
const zlib = require("zlib");

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** parts: { path: string | Buffer }. `lie` writes a small size in the headers for a part, as a zip bomb would. */
function zip(parts, { lie = [], locked = false } = {}) {
  const out = [], list = []; let at = 0;
  for (const [name, body] of Object.entries(parts)) {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(body), store = /\.(png|jpe?g)$/.test(name), data = store ? raw : zlib.deflateRawSync(raw), n = Buffer.from(name), full = lie.includes(name) ? 1000 : raw.length;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(locked ? 1 : 0, 6); h.writeUInt16LE(store ? 0 : 8, 8); h.writeUInt32LE(crc(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(full, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(locked ? 1 : 0, 8); c.writeUInt16LE(store ? 0 : 8, 10); c.writeUInt32LE(crc(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(full, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    out.push(h, n, data); list.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length / 2, 8); e.writeUInt16LE(list.length / 2, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, e]);
}

/** A PNG. `paint(x, y)` gives [r, g, b]; without it, only the header's size is real (a picture that claims to be huge). */
function png(w, h, paint) {
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length, 0); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b), 0); return Buffer.concat([o.subarray(0, 4), b, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  let raw = Buffer.alloc(100);
  if (paint) { raw = Buffer.alloc(h * (1 + w * 3)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = paint(x, y), o = y * (1 + w * 3) + 1 + x * 3; raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}
/** Something like a photo: soft shapes and grain, different for each seed, so it doesn't squeeze down to nothing. */
const photo = (seed, w = 800, h = 500) => { let r = seed * 7919 + 1; const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) >> 16) & 31; return png(w, h, (x, y) => { const a = Math.sin((x + seed * 90) / (60 + seed)) * 60, b = Math.cos(y / (45 + seed)) * 60, n = rnd(); return [130 + a + n & 255, 120 + b + n & 255, 110 + (a * b) / 60 + n & 255]; }); };

const x = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relsXml = list => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${x(target)}"${ext ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
const PNS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"`;

/* ---------- slides ---------- */
const run = (t, look = "", inner = "") => `<a:r><a:rPr lang="en-US"${look}>${inner}</a:rPr><a:t>${x(t)}</a:t></a:r>`;
/** A paragraph: text, or ready-made runs; `lvl` its depth; `pr` what goes in its properties (a bullet kind). */
const para = (t, lvl = 0, pr = "") => `<a:p><a:pPr lvl="${lvl}">${pr}</a:pPr>${t.startsWith("<") ? t : run(t)}</a:p>`;
const holder = (type, body, idx = "") => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${type || "Content"} Placeholder"/><p:cNvSpPr/><p:nvPr><p:ph${type ? ` type="${type}"` : ""}${idx ? ` idx="${idx}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`;
const box = body => `<p:sp><p:nvSpPr><p:cNvPr id="9" name="TextBox 8"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`;
const pic = (rid, alt = "", { size = 5000000, crop = "", link = false } = {}) => `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="${x(alt)}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:${link ? "link" : "embed"}="${rid}"/>${crop}<a:stretch/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size}" cy="${size}"/></a:xfrm></p:spPr></p:pic>`;
const frame = (uri, inner) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Frame"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">${inner}</a:graphicData></a:graphic></p:graphicFrame>`;
const table = rows => frame("http://schemas.openxmlformats.org/drawingml/2006/table", `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid/>${rows.map(r => `<a:tr h="1">${r.map(c => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(c)}</a:txBody><a:tcPr/></a:tc>`).join("")}</a:tr>`).join("")}</a:tbl>`);
const chart = () => frame("http://schemas.openxmlformats.org/drawingml/2006/chart", `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdC"/>`);

/** slides: [{ title, body (XML of its shapes), notes, rels: [[id, type, target, external]], hidden }]; media: { "image1.png": Buffer } */
function pptx(slides, media = {}, extra = {}, opts) {
  const parts = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    "_rels/.rels": relsXml([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `${HEAD}<p:presentation ${PNS}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relsXml(slides.map((_, i) => [`rId${i + 1}`, "slide", `slides/slide${i + 1}.xml`])),
    "ppt/slideLayouts/slideLayout1.xml": `${HEAD}<p:sldLayout ${PNS}><p:cSld><p:spTree>${holder("body", para("Click to edit"), "7").replace("<a:lstStyle/>", '<a:lstStyle><a:lvl1pPr><a:buNone/></a:lvl1pPr></a:lstStyle>')}</p:spTree></p:cSld></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relsXml([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
    "ppt/slideMasters/slideMaster1.xml": `${HEAD}<p:sldMaster ${PNS}><p:cSld><p:spTree/></p:cSld><p:txStyles><p:titleStyle/><p:bodyStyle><a:lvl1pPr><a:buChar char="•"/></a:lvl1pPr><a:lvl2pPr><a:buChar char="–"/></a:lvl2pPr></p:bodyStyle></p:txStyles></p:sldMaster>`
  };
  slides.forEach((s, i) => {
    const n = i + 1;
    parts[`ppt/slides/slide${n}.xml`] = `${HEAD}<p:sld ${PNS}${s.hidden ? ' show="0"' : ""}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${s.title ? holder("title", para(run(s.title))) : ""}${s.body || ""}${holder("sldNum", para(String(n)), "12")}</p:spTree></p:cSld></p:sld>`;
    parts[`ppt/slides/_rels/slide${n}.xml.rels`] = relsXml([["rIdL", "slideLayout", "../slideLayouts/slideLayout1.xml"], ...(s.notes ? [["rIdN", "notesSlide", `../notesSlides/notesSlide${n}.xml`]] : []), ...(s.rels || [])]);
    if (s.notes) parts[`ppt/notesSlides/notesSlide${n}.xml`] = `${HEAD}<p:notes ${PNS}><p:cSld><p:spTree>${holder("sldImg", "")}${holder("body", s.notes.map(t => para(t)).join(""), "1")}</p:spTree></p:cSld></p:notes>`;
  });
  for (const [k, v] of Object.entries(media)) parts[`ppt/media/${k}`] = v;
  return zip({ ...parts, ...extra }, opts);
}

/* ---------- Word ---------- */
const WNS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"`;
const wr = (t, pr = "") => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${x(t)}</w:t></w:r>`;
const wp = (t, pr = "") => `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${t.startsWith("<") ? t : wr(t)}</w:p>`;
const li = (t, lvl = 0, num = 1) => wp(t, `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${num}"/></w:numPr>`);
const wtable = rows => `<w:tbl><w:tblPr><w:tblLook w:val="04A0" w:firstRow="1"/></w:tblPr>${rows.map(r => `<w:tr>${r.map(c => `<w:tc><w:tcPr/>${wp(c)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
const wpic = (rid, alt = "") => `<w:r><w:drawing><wp:inline><wp:extent cx="3000000" cy="2000000"/><wp:docPr id="1" name="Picture 1" descr="${x(alt)}"/><a:graphic><a:graphicData uri="pic"><a:blip r:embed="${rid}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
function docx(body, { rels = [], media = {}, footnotes = "", extra = {}, opts } = {}) {
  const abs = (id, fmts) => `<w:abstractNum w:abstractNumId="${id}">${fmts.map((f, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${f}"/></w:lvl>`).join("")}</w:abstractNum>`;
  const style = (id, name, pr = "", type = "paragraph", r = "") => `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${pr}${r}</w:style>`;
  const parts = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "_rels/.rels": relsXml([["rId1", "officeDocument", "word/document.xml"]]),
    "word/document.xml": `${HEAD}<w:document ${WNS}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    "word/_rels/document.xml.rels": relsXml([["s1", "styles", "styles.xml"], ["n1", "numbering", "numbering.xml"], ...(footnotes ? [["f1", "footnotes", "footnotes.xml"]] : []), ...rels]),
    "word/styles.xml": `${HEAD}<w:styles ${WNS}>${style("Title", "Title")}${style("Heading1", "heading 1")}${style("Heading2", "heading 2")}${style("Heading4", "heading 4")}${style("MyHead", "Section heading", '<w:basedOn w:val="Heading2"/>')}${style("ListNumber", "List Number", '<w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr>')}${style("TOC1", "toc 1")}${style("Strong", "Strong", "", "character", "<w:rPr><w:b/></w:rPr>")}</w:styles>`,
    "word/numbering.xml": `${HEAD}<w:numbering ${WNS}>${abs(0, ["bullet", "bullet", "bullet"])}${abs(1, ["decimal", "lowerLetter"])}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`
  };
  if (footnotes) parts["word/footnotes.xml"] = `${HEAD}<w:footnotes ${WNS}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote>${footnotes}</w:footnotes>`;
  for (const [k, v] of Object.entries(media)) parts[`word/media/${k}`] = v;
  return zip({ ...parts, ...extra }, opts);
}

/** The outer format of old .doc and .ppt files, and of a file with a password: a directory naming what's inside. */
function ole(names) {
  const b = Buffer.alloc(4096);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b); b.writeUInt16LE(9, 30); b.writeUInt32LE(1, 48);
  names.forEach((n, i) => b.write(n, 1024 + i * 128, "utf16le"));
  return b;
}
/** A 60-slide lecture: bullets on every slide, a photo on two in three, tables, notes, a chart and a logo throughout. */
function bigDeck() {
  const media = { "logo.png": png(300, 120, (a, b) => [a & 255, 40, b & 255]) }, topics = ["Membranes", "Enzymes", "Respiration", "Photosynthesis", "Mitosis", "Genetics"];
  const slides = Array.from({ length: 60 }, (_, i) => {
    const n = i + 1, t = topics[i % 6], rels = [["rIdLogo", "image", "../media/logo.png"]];
    let body = holder("", para(`${t} are covered in week ${Math.floor(i / 6) + 1}, with one idea to remember from this slide`) + para(`A closer look at how ${t.toLowerCase()} work in a living cell`, 1) + para(`Exam tip ${n}: explain it in your own words before you look it up`), "1") + pic("rIdLogo", "logo", { size: 900000 });
    if (n % 3) { media[`photo${n}.png`] = photo(n); rels.push(["rIdP", "image", `../media/photo${n}.png`]); body += pic("rIdP", `Figure ${n}: ${t.toLowerCase()} under the microscope`); }
    if (n % 10 === 0) body += table([["Stage", "What happens"], ["One", `${t} begin`], ["Two", `${t} finish`]]);
    if (n === 45) { body += chart(); rels.push(["rIdC", "chart", "../charts/chart1.xml"]); }
    return { title: `${t}, part ${Math.floor(i / 6) + 1}`, body, rels, notes: n % 2 ? [`Say why ${t.toLowerCase()} matter before moving on.`] : null };
  });
  return pptx(slides, media);
}
module.exports = { zip, png, photo, pptx, docx, ole, bigDeck, run, para, holder, box, pic, frame, table, chart, wr, wp, li, wtable, wpic };
