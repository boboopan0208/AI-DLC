(() => {
  "use strict";

  const encoder = new TextEncoder();
  const documentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const escapeXml = value => String(value).replace(/[&<>"]/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
  })[char]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    let centralSize = 0;

    for (const [path, content] of Object.entries(files)) {
      const name = encoder.encode(path);
      const data = encoder.encode(content);
      const checksum = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, checksum, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      localParts.push(local.buffer, name, data);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(14, 33, true);
      central.setUint32(16, checksum, true);
      central.setUint32(20, data.length, true);
      central.setUint32(24, data.length, true);
      central.setUint16(28, name.length, true);
      central.setUint32(42, offset, true);
      centralParts.push(central.buffer, name);
      centralSize += central.byteLength + name.length;
      offset += local.byteLength + name.length + data.length;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, Object.keys(files).length, true);
    end.setUint16(10, Object.keys(files).length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, end.buffer], { type: documentType });
  }

  function makeDocument(project, requirement, version, sections) {
    const paragraph = (value, size, bold = false) => `<w:p><w:r><w:rPr>${bold ? "<w:b/>" : ""}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r></w:p>`;
    const body = [
      paragraph(requirement.title, 36, true),
      paragraph(`${project.name} · ${requirement.id} · v${version.number}.0 · ${version.author} · ${version.date}`, 22),
      ...sections.flatMap(([key, label]) => [
        paragraph(label, 26, true),
        ...version.fields[key].split("\n").map(line => paragraph(line, 22)),
      ]),
      paragraph("来源材料", 26, true),
      paragraph(requirement.attachment || requirement.brief || "需求简述", 22),
    ].join("");
    return zip({
      "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${documentType}.main+xml"/></Types>`,
      "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`,
    });
  }

  function download(project, requirement, version, sections) {
    const url = URL.createObjectURL(makeDocument(project, requirement, version, sections));
    const link = document.createElement("a");
    link.href = url;
    link.download = requirement.title.replace(/[<>:"/\\|?*]/g, "_") + `-v${version.number}.0.docx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (typeof module === "object" && module.exports) module.exports = { makeDocument };
  else globalThis.DlcExport = { download };
})();
