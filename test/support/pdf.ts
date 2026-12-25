/** A real PDF with one line of text a page. The random text makes each one different unless `text` is given. */
export function makePdf({ text = `Sleep and screen time, copy ${Math.random()}`, pages = 1, title = "" } = {}): Uint8Array<ArrayBuffer> {
  const line = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`;
  const firstPage = 5;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${Array.from({ length: pages }, (_, index) => `${firstPage + index} 0 R`).join(" ")}]/Count ${pages}>>`,
    `<</Length ${line.length}>>stream\n${line}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ...Array.from({ length: pages }, () => "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 3 0 R/Resources<</Font<</F1 4 0 R>>>>>>"),
    `<</Title(${title})>>`,
  ];
  let body = "%PDF-1.4\n";
  const at = objects.map((object, index) => { const start = body.length; body += `${index + 1} 0 obj${object}endobj\n`; return start; });
  const xref = body.length;
  const size = objects.length + 1;
  body += `xref\n0 ${size}\n0000000000 65535 f \n${at.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer<</Size ${size}/Root 1 0 R/Info ${objects.length} 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(body);
}
