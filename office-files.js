const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const appsApi = require("./apps");

const OFFICE_APP_FORMATS = {
  word: [".docx", ".doc"],
  excel: [".xlsx", ".xls", ".csv"],
  powerpoint: [".pptx", ".ppt"],
  publisher: [".pub"],
};
const DEFAULT_OFFICE_FORMATS = {
  word: ".docx",
  excel: ".xlsx",
  powerpoint: ".pptx",
  publisher: ".pub",
};
const SUPPORTED_OFFICE_FORMATS = new Set([".docx", ".xlsx", ".pptx", ".doc", ".xls", ".ppt", ".pub", ".csv"]);
const RESERVED_FILE_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.content, "utf8");
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(33, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function contentTypes(overrides) {
  const parts = overrides.map(([name, type]) => `<Override PartName="/${name}" ContentType="${type}"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts}</Types>`;
}

function rootRelationships(target) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;
}

function docxEntries() {
  return [
    {
      name: "[Content_Types].xml",
      content: contentTypes([["word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"]]),
    },
    { name: "_rels/.rels", content: rootRelationships("word/document.xml") },
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="907" w:bottom="1134" w:left="907"/></w:sectPr></w:body></w:document>`,
    },
  ];
}

function xlsxEntries() {
  return [
    {
      name: "[Content_Types].xml",
      content: contentTypes([
        ["xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"],
        ["xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"],
      ]),
    },
    { name: "_rels/.rels", content: rootRelationships("xl/workbook.xml") },
    {
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`,
    },
  ];
}

function groupShapeProperties() {
  return `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
}

function themeXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function pptxEntries() {
  const presentationRelationships = [
    ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
    ["rId2", "slide", "slides/slide1.xml"],
    ["rId3", "presProps", "presProps.xml"],
    ["rId4", "viewProps", "viewProps.xml"],
    ["rId5", "tableStyles", "tableStyles.xml"],
    ["rId6", "theme", "theme/theme1.xml"],
  ].map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("");
  return [
    {
      name: "[Content_Types].xml",
      content: contentTypes([
        ["ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"],
        ["ppt/slideMasters/slideMaster1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"],
        ["ppt/slideLayouts/slideLayout1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"],
        ["ppt/slides/slide1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"],
        ["ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"],
        ["ppt/presProps.xml", "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"],
        ["ppt/viewProps.xml", "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"],
        ["ppt/tableStyles.xml", "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"],
      ]),
    },
    { name: "_rels/.rels", content: rootRelationships("ppt/presentation.xml") },
    {
      name: "ppt/presentation.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presentationRelationships}</Relationships>`,
    },
    {
      name: "ppt/slides/slide1.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree>${groupShapeProperties()}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    },
    {
      name: "ppt/slides/_rels/slide1.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
    },
    {
      name: "ppt/slideLayouts/slideLayout1.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${groupShapeProperties()}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    },
    {
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    },
    {
      name: "ppt/slideMasters/slideMaster1.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${groupShapeProperties()}</p:spTree></p:cSld><p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
    },
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`,
    },
    { name: "ppt/theme/theme1.xml", content: themeXml() },
    {
      name: "ppt/presProps.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentationPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:extLst/></p:presentationPr>`,
    },
    {
      name: "ppt/viewProps.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:viewPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:normalViewPr><p:restoredLeft sz="15600"/><p:restoredTop sz="96000"/></p:normalViewPr></p:viewPr>`,
    },
    {
      name: "ppt/tableStyles.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
    },
  ];
}

function resolveOfficeFormat(app, extension, name) {
  const appKey = appsApi.resolveApplicationKey(app || "");
  const nameExtension = path.extname(String(name || "")).toLowerCase();
  let selected = String(extension || "").trim().toLowerCase();
  if (!selected && SUPPORTED_OFFICE_FORMATS.has(nameExtension)) selected = nameExtension;
  if (!selected && appKey) selected = DEFAULT_OFFICE_FORMATS[appKey];
  if (!selected) {
    throw new Error("Ofis dastur yoki .docx, .xlsx, .pptx, .pub formatini aniqlashtiring.");
  }
  if (!selected.startsWith(".")) selected = `.${selected}`;
  if (!SUPPORTED_OFFICE_FORMATS.has(selected)) {
    throw new Error(`Qo'llab-quvvatlanmaydigan ofis formati: ${selected}`);
  }
  if (appKey && !OFFICE_APP_FORMATS[appKey]?.includes(selected)) {
    throw new Error(`${appsApi.APP_DEFINITIONS[appKey].aliases[0]} uchun ${selected} formati mos emas.`);
  }
  return { appKey, extension: selected };
}

function cleanOfficeFileName(name, extension) {
  let cleaned = String(name || "").trim().replace(/^["']|["']$/g, "");
  if (!cleaned || cleaned.length > 180 || /[<>:"/\\|?*\u0000-\u001f]/.test(cleaned)) {
    throw new Error("Fayl nomi noto'g'ri yoki juda uzun.");
  }
  if (path.extname(cleaned).toLowerCase() === extension) cleaned = cleaned.slice(0, -extension.length);
  cleaned = cleaned.replace(/[. ]+$/g, "").trim();
  const baseName = path.basename(cleaned, path.extname(cleaned));
  if (!cleaned || cleaned === "." || cleaned === ".." || RESERVED_FILE_NAMES.test(baseName)) {
    throw new Error("Bu fayl nomidan foydalanish mumkin emas.");
  }
  return `${cleaned}${extension}`;
}

function runPowerShell(script, target) {
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      timeout: 45_000,
      env: { ...process.env, KVANT_OFFICE_TARGET: target },
    }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`Office COM orqali fayl yaratib bo'lmadi: ${String(stderr || error.message).trim()}`));
        return;
      }
      resolve();
    });
  });
}

async function createComOfficeFile(target, extension) {
  const scripts = {
    ".doc": `$ErrorActionPreference='Stop'; $app=New-Object -ComObject Word.Application; try { $app.Visible=$false; $doc=$app.Documents.Add(); $doc.SaveAs([ref]$env:KVANT_OFFICE_TARGET); $doc.Close() } finally { $app.Quit() }`,
    ".xls": `$ErrorActionPreference='Stop'; $app=New-Object -ComObject Excel.Application; try { $app.Visible=$false; $book=$app.Workbooks.Add(); $book.SaveAs($env:KVANT_OFFICE_TARGET); $book.Close($false) } finally { $app.Quit() }`,
    ".ppt": `$ErrorActionPreference='Stop'; $app=New-Object -ComObject PowerPoint.Application; try { $presentation=$app.Presentations.Add($true); $presentation.SaveAs($env:KVANT_OFFICE_TARGET); $presentation.Close() } finally { $app.Quit() }`,
    ".pub": `$ErrorActionPreference='Stop'; $app=New-Object -ComObject Publisher.Application; try { $doc=$app.Documents.Add(); $doc.SaveAs($env:KVANT_OFFICE_TARGET); $doc.Close() } finally { $app.Quit() }`,
  };
  await runPowerShell(scripts[extension], target);
}

async function createOfficeFile({ name, app = "", directory, extension = "" }) {
  if (!directory || !fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error("Fayl saqlanadigan mavjud papkani ko'rsating.");
  }
  const { extension: format } = resolveOfficeFormat(app, extension, name);
  const fileName = cleanOfficeFileName(name, format);
  const target = path.join(path.resolve(directory), fileName);
  if (fs.existsSync(target)) {
    throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${target}`);
  }

  if ([".docx", ".xlsx", ".pptx"].includes(format)) {
    const entries = format === ".docx" ? docxEntries() : format === ".xlsx" ? xlsxEntries() : pptxEntries();
    try {
      await fs.promises.writeFile(target, createZip(entries), { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${target}`);
      throw error;
    }
  } else if (format === ".csv") {
    try {
      await fs.promises.writeFile(target, Buffer.alloc(0), { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`Bu nomdagi fayl allaqachon mavjud: ${target}`);
      throw error;
    }
  } else {
    await createComOfficeFile(target, format);
  }

  if (!fs.existsSync(target)) throw new Error("Fayl yaratildi, ammo saqlangan holatini tekshirib bo'lmadi.");
  return target;
}

module.exports = {
  OFFICE_APP_FORMATS,
  DEFAULT_OFFICE_FORMATS,
  SUPPORTED_OFFICE_FORMATS,
  resolveOfficeFormat,
  cleanOfficeFileName,
  createOfficeFile,
};
