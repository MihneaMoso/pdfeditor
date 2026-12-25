/**
 * Deterministic synthetic PDF fixtures.
 *
 * Everything here is generated from scratch with `PdfWriter`: no third-party
 * documents, no personal or confidential data. Run `scripts/generate-fixtures.mjs`
 * (via `vp run fixtures`) to rewrite `test/fixtures/*.pdf`.
 */

import {
  PdfName,
  PdfRefValue,
  PdfString,
  PdfWriter,
  pdfStringFromText,
  type PdfDict,
  type PdfValue,
} from "./pdf-writer.ts";

const encoder = new TextEncoder();

export const FIXTURE_PASSWORD = "secret-fixture";

/* ------------------------------------------------------------------ */
/* Shared helpers                                                     */
/* ------------------------------------------------------------------ */

const HELVETICA = "/F1";
const HELVETICA_BOLD = "/F2";

interface PageSpec {
  width: number;
  height: number;
  content: string;
  annots?: PdfRefValue[];
  rotation?: number;
}

interface FixtureOptions {
  title?: string;
  pages: PageSpec[];
  extraObjects?: (writer: PdfWriter, catalog: number) => void;
  encrypt?: { userPassword: string; ownerPassword?: string };
  withForm?: boolean;
}

function buildFixture(options: FixtureOptions): Uint8Array {
  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const fontRegular = writer.set(writer.reserve(), {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica"),
  });
  const fontBold = writer.set(writer.reserve(), {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica-Bold"),
  });

  const pageRefs: PdfRefValue[] = [];
  const pageNumberById = new Map<number, number>();

  options.pages.forEach((spec, index) => {
    const pageNum = writer.reserve();
    const contentNum = writer.reserve();
    const stream = writer.setStream(
      contentNum,
      {
        Type: new PdfName("XObject"),
        Subtype: new PdfName("Form"),
        FormType: 1,
        BBox: [0, 0, spec.width, spec.height],
        Resources: {
          Font: {
            F1: writer.ref(fontRegular),
            F2: writer.ref(fontBold),
          },
        },
      },
      encoder.encode(spec.content),
    );
    stream;

    const pageDict: PdfDict = {
      Type: new PdfName("Page"),
      Parent: writer.ref(pagesTree),
      MediaBox: [0, 0, spec.width, spec.height],
      Contents: writer.ref(contentNum),
      Resources: {
        Font: {
          F1: writer.ref(fontRegular),
          F2: writer.ref(fontBold),
        },
        ProcSet: [new PdfName("PDF"), new PdfName("Text")],
      },
    };
    if (spec.annots && spec.annots.length > 0) {
      pageDict.Annots = spec.annots;
    }
    if (spec.rotation) {
      pageDict.Rotate = spec.rotation;
    }
    writer.set(pageNum, pageDict);
    pageRefs.push(writer.ref(pageNum));
    pageNumberById.set(index, pageNum);
  });

  writer.set(pagesTree, {
    Type: new PdfName("Pages"),
    Kids: pageRefs,
    Count: pageRefs.length,
    Resources: {
      Font: {
        F1: writer.ref(fontRegular),
        F2: writer.ref(fontBold),
      },
    },
  });

  const info = writer.reserve();
  writer.set(info, {
    Title: pdfStringFromText(options.title ?? "Synthetic Fixture"),
    Author: pdfStringFromText("Fixture Generator"),
    Producer: pdfStringFromText("pdfeditor test fixtures"),
  });

  const catalogDict: PdfDict = {
    Type: new PdfName("Catalog"),
    Pages: writer.ref(pagesTree),
  };
  options.extraObjects?.(writer, catalog);
  if (options.withForm !== false) {
    catalogDict.MarkInfo = { Marked: true };
  }
  writer.set(catalog, catalogDict);

  return writer.build({ root: catalog, info, encrypt: options.encrypt });
}

/* ------------------------------------------------------------------ */
/* 1. Simple text document                                            */
/* ------------------------------------------------------------------ */

export function createSimpleTextPdf(): Uint8Array {
  return buildFixture({
    title: "Simple Text",
    pages: [
      {
        width: 612,
        height: 792,
        content: `BT
${HELVETICA_BOLD} 28 Tf
72 700 Td
(Sample Document) Tj
0 -40 Td
${HELVETICA} 12 Tf
(This fixture contains nothing but plain, searchable text.) Tj
0 -24 Td
(The total is 1,234.56 dollars.) Tj
0 -24 Td
(Jane Doe signed the agreement on 4 May 2026.) Tj
ET
`,
      },
    ],
  });
}

/* ------------------------------------------------------------------ */
/* 2. Multi-page document                                             */
/* ------------------------------------------------------------------ */

export function createMultiPagePdf(pageCount = 6): Uint8Array {
  const pages = Array.from({ length: pageCount }, (_, index) => ({
    width: 612,
    height: 792,
    content: `BT
${HELVETICA_BOLD} 20 Tf
72 720 Td
(Chapter ${index + 1}) Tj
0 -36 Td
${HELVETICA} 11 Tf
(Body text for page ${index + 1} of ${pageCount}. Alpha beta gamma delta epsilon.) Tj
0 -22 Td
(The invoice reference INV-2026-00${index + 1} appears here.) Tj
ET
`,
  }));
  return buildFixture({ title: "Multipage", pages });
}

/* ------------------------------------------------------------------ */
/* 3. Graphics, vectors and an embedded image with text pixels         */
/* ------------------------------------------------------------------ */

function textAsRawImage(text: string): { width: number; height: number; data: Uint8Array } {
  // A 5x7 bitmap font, enough for the synthetic "image with embedded text".
  const glyphs: Record<string, string[]> = {
    S: ["01110", "10001", "10000", "01110", "00001", "10001", "01110"],
    E: ["11111", "10000", "11110", "10000", "10000", "10000", "11111"],
    C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  };
  const cell = 6;
  const height = 7;
  const width = Math.max(1, text.length * cell);
  const data = new Uint8Array(width * height * 3);
  let x = 0;
  for (const char of text) {
    const glyph = glyphs[char.toUpperCase()] ?? glyphs[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] === "1") {
          const px = x + col;
          const py = row;
          const at = (py * width + px) * 3;
          data[at] = 0x11;
          data[at + 1] = 0x11;
          data[at + 2] = 0x11;
        }
      }
    }
    x += cell;
  }
  return { width, height, data };
}

export function createGraphicsPdf(): Uint8Array {
  const image = textAsRawImage("SECRET TEXT");
  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const pageNum = writer.reserve();
  const contentNum = writer.reserve();
  const imageNum = writer.reserve();
  const fontNum = writer.reserve();
  const squareNum = writer.reserve();

  writer.set(fontNum, {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica"),
  });
  writer.setStream(
    imageNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Image"),
      Width: image.width,
      Height: image.height,
      ColorSpace: new PdfName("DeviceRGB"),
      BitsPerComponent: 8,
    },
    image.data,
  );

  const content = `q
60 0 0 60 72 300 cm
/Im1 Do
Q
0.2 0.35 0.9 RG
4 w
72 250 200 60 re S
0.85 0.2 0.2 RG
2 w
72 240 m 272 200 l S
0.1 0.6 0.3 rg
70 200 300 20 re f
BT
/F1 14 Tf
72 540 Td
(Graphics Fixture) Tj
0 -24 Td
(F1 10 Tf
(Vector rectangle above; image below holds rendered text pixels.)
ET
`.replace("F1 10 Tf", "/F1 10 Tf");

  writer.setStream(
    contentNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: {
        Font: { F1: writer.ref(fontNum) },
        XObject: { Im1: writer.ref(imageNum) },
      },
    },
    encoder.encode(content),
  );

  const square = {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Square"),
    Rect: [72, 400, 272, 460],
    C: [0.1, 0.4, 0.9],
    T: pdfStringFromText("Fixture Author"),
  };
  writer.set(squareNum, square);

  writer.set(pageNum, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentNum),
    Resources: {
      Font: { F1: writer.ref(fontNum) },
      XObject: { Im1: writer.ref(imageNum) },
    },
    Annots: [writer.ref(squareNum)],
  });

  writer.set(pagesTree, {
    Type: new PdfName("Pages"),
    Kids: [writer.ref(pageNum)],
    Count: 1,
  });

  const info = writer.reserve();
  writer.set(info, { Title: pdfStringFromText("Graphics") });

  writer.set(catalog, { Type: new PdfName("Catalog"), Pages: writer.ref(pagesTree) });
  return writer.build({ root: catalog, info });
}

/* ------------------------------------------------------------------ */
/* 4. Rotated and multi-line text                                      */
/* ------------------------------------------------------------------ */

export function createRotatedTextPdf(): Uint8Array {
  return buildFixture({
    title: "Rotated Text",
    pages: [
      {
        width: 612,
        height: 792,
        content: `BT
/F2 22 Tf
72 690 Td
(Rotation Fixture) Tj
0 -48 Td
/F1 12 Tf
0 0 1 rg
72 600 Td
(First normal line, redaction target ALPHA.) Tj
0 -20 Td
0 0.5 0 rg
(Second normal line, target BETA.) Tj
ET
BT
/F1 12 Tf
0 0 0 rg
90 rotate
330 60 Td
(Rotated text GAMMA on a slant) Tj
ET
BT
/F1 12 Tf
0 0 0 rg
45 rotate
72 120 Td
(Diagonal text DELTA) Tj
ET
BT
/F1 9 Tf
3 Tr
72 400 Td
(Invisible render mode text EPSILON) Tj
ET
`,
      },
    ],
  });
}

/* ------------------------------------------------------------------ */
/* 5. AcroForm document                                               */
/* ------------------------------------------------------------------ */

export function createFormPdf(): Uint8Array {
  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const pageNum = writer.reserve();
  const contentNum = writer.reserve();
  const fontNum = writer.reserve();
  const acroFormNum = writer.reserve();

  const textField = writer.reserve();
  const textWidget = writer.reserve();
  const textAppearance = writer.reserve();
  const checkboxField = writer.reserve();
  const checkboxWidget = writer.reserve();
  const checkboxOn = writer.reserve();
  const checkboxOff = writer.reserve();
  const radioField = writer.reserve();
  const radioYes = writer.reserve();
  const radioNo = writer.reserve();
  const choiceField = writer.reserve();
  const choiceWidget = writer.reserve();

  writer.set(fontNum, {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica"),
  });

  const blankAppearance = (box: number[]): PdfDict => ({
    Type: new PdfName("XObject"),
    Subtype: new PdfName("Form"),
    FormType: 1,
    BBox: box,
    Resources: {},
  });
  const blankAppearanceData = (): Uint8Array => encoder.encode("");

  writer.setStream(textAppearance, blankAppearance([0, 0, 200, 20]), blankAppearanceData());

  writer.setStream(
    checkboxOn,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 12, 12],
      Resources: {},
    },
    encoder.encode("0.1 w 2 2 m 10 2 l 10 10 l 2 10 l S"),
  );

  writer.setStream(
    checkboxOff,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 12, 12],
      Resources: {},
    },
    encoder.encode(""),
  );

  writer.set(textWidget, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Tx"),
    Rect: [72, 640, 272, 660],
    T: pdfStringFromText("full_name"),
    V: pdfStringFromText(""),
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
    F: 4,
    P: writer.ref(pageNum),
    AP: { N: writer.ref(textAppearance) },
    MK: {},
  });
  writer.set(textField, {
    FT: new PdfName("Tx"),
    T: pdfStringFromText("full_name"),
    V: pdfStringFromText(""),
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
    Kids: [writer.ref(textWidget)],
  });

  writer.set(checkboxWidget, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Btn"),
    Rect: [72, 600, 84, 612],
    T: pdfStringFromText("subscribe"),
    AS: new PdfName("Off"),
    F: 4,
    P: writer.ref(pageNum),
    AP: { N: { Yes: writer.ref(checkboxOn), Off: writer.ref(checkboxOff) } },
    MK: {},
  });
  writer.set(checkboxField, {
    FT: new PdfName("Btn"),
    T: pdfStringFromText("subscribe"),
    V: new PdfName("Off"),
    Kids: [writer.ref(checkboxWidget)],
  });

  writer.set(radioYes, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Btn"),
    Rect: [72, 560, 84, 572],
    T: pdfStringFromText("plan"),
    AS: new PdfName("Off"),
    F: 4,
    P: writer.ref(pageNum),
    Parent: writer.ref(radioField),
    AP: { N: { Yes: writer.ref(checkboxOn), Off: writer.ref(checkboxOff) } },
    MK: {},
  });
  writer.set(radioNo, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Btn"),
    Rect: [152, 560, 164, 572],
    T: pdfStringFromText("plan"),
    AS: new PdfName("Off"),
    F: 4,
    P: writer.ref(pageNum),
    Parent: writer.ref(radioField),
    AP: { N: { Yes: writer.ref(checkboxOn), Off: writer.ref(checkboxOff) } },
    MK: {},
  });
  writer.set(radioField, {
    FT: new PdfName("Btn"),
    T: pdfStringFromText("plan"),
    Ff: 32768,
    V: new PdfName("Off"),
    Kids: [writer.ref(radioYes), writer.ref(radioNo)],
  });

  writer.set(choiceWidget, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Ch"),
    Rect: [72, 520, 272, 540],
    T: pdfStringFromText("country"),
    Opt: [
      [pdfStringFromText("NL"), pdfStringFromText("Netherlands")],
      [pdfStringFromText("JP"), pdfStringFromText("Japan")],
    ],
    Ff: 131072,
    F: 4,
    P: writer.ref(pageNum),
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
    AP: { N: writer.ref(textAppearance) },
    MK: {},
  });
  writer.set(choiceField, {
    FT: new PdfName("Ch"),
    T: pdfStringFromText("country"),
    Ff: 131072,
    Opt: [
      [pdfStringFromText("NL"), pdfStringFromText("Netherlands")],
      [pdfStringFromText("JP"), pdfStringFromText("Japan")],
    ],
    Kids: [writer.ref(choiceWidget)],
  });

  writer.setStream(
    contentNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: { Font: { F1: writer.ref(fontNum) } },
    },
    encoder.encode(`BT
/F2 22 Tf
72 700 Td
(Form Fixture) Tj
0 -40 Td
/F1 11 Tf
(Full name below)
ET`),
  );

  writer.set(pageNum, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentNum),
    Resources: { Font: { F1: writer.ref(fontNum) } },
    Annots: [
      writer.ref(textWidget),
      writer.ref(checkboxWidget),
      writer.ref(radioYes),
      writer.ref(radioNo),
      writer.ref(choiceWidget),
    ],
  });

  writer.set(acroFormNum, {
    Fields: [
      writer.ref(textField),
      writer.ref(checkboxField),
      writer.ref(radioField),
      writer.ref(choiceField),
    ],
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
    DR: { Font: { F1: writer.ref(fontNum) } },
  });

  writer.set(pagesTree, { Type: new PdfName("Pages"), Kids: [writer.ref(pageNum)], Count: 1 });

  writer.set(catalog, {
    Type: new PdfName("Catalog"),
    Pages: writer.ref(pagesTree),
    AcroForm: writer.ref(acroFormNum),
  });

  return writer.build({ root: catalog });
}

/* ------------------------------------------------------------------ */
/* 6. Document with pre-existing annotations                           */
/* ------------------------------------------------------------------ */

export function createAnnotatedPdf(): Uint8Array {
  const page: PageSpec & {} = { width: 612, height: 792, content: "" };
  page;

  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const pageNum = writer.reserve();
  const contentNum = writer.reserve();
  const fontNum = writer.reserve();

  writer.set(fontNum, {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica"),
  });

  writer.setStream(
    contentNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: { Font: { F1: writer.ref(fontNum) } },
    },
    encoder.encode(`BT
/F2 20 Tf
72 700 Td
(Annotated Fixture) Tj
0 -36 Td
/F1 12 Tf
(A highlight already covers the phrase ZULU VOICE on this page.) Tj
0 -22 Td
(A free text note sits to the right of the third line.)
ET`),
  );

  const highlight = {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Highlight"),
    Rect: [72, 640, 240, 656],
    QuadPoints: [72, 656, 240, 656, 72, 640, 240, 640],
    C: [1, 1, 0],
    T: pdfStringFromText("Existing Author"),
  };
  const square = {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Square"),
    Rect: [300, 600, 400, 640],
    C: [0.2, 0.4, 0.8],
  };
  const freeText = {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("FreeText"),
    Rect: [300, 520, 480, 560],
    Contents: pdfStringFromText("Existing note"),
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
  };

  const highlightNum = writer.set(writer.reserve(), highlight);
  const squareNum = writer.set(writer.reserve(), square);
  const freeTextNum = writer.set(writer.reserve(), freeText);

  writer.set(pageNum, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentNum),
    Resources: { Font: { F1: writer.ref(fontNum) } },
    Annots: [writer.ref(highlightNum), writer.ref(squareNum), writer.ref(freeTextNum)],
  });
  writer.set(pagesTree, { Type: new PdfName("Pages"), Kids: [writer.ref(pageNum)], Count: 1 });
  writer.set(catalog, { Type: new PdfName("Catalog"), Pages: writer.ref(pagesTree) });
  return writer.build({ root: catalog });
}

/* ------------------------------------------------------------------ */
/* 7. Large document                                                   */
/* ------------------------------------------------------------------ */

export function createLargePdf(pageCount = 150): Uint8Array {
  const pages = Array.from({ length: pageCount }, (_, index) => ({
    width: 595,
    height: 842,
    content: `BT
/F2 16 Tf
60 780 Td
(Page ${index + 1}) Tj
0 -30 Td
/F1 10 Tf
(Generated content for stress testing scroll virtualization and memory.)
ET
q
0.9 0.9 0.95 rg
60 60 ${475 + (index % 7) * 10} 400 re f
Q
`,
  }));
  return buildFixture({ title: "Large", pages });
}

/* ------------------------------------------------------------------ */
/* 8. Redaction adversarial document                                   */
/* ------------------------------------------------------------------ */

export function createRedactionAdversarialPdf(): Uint8Array {
  const image = textAsRawImage("SNEAKY");
  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const pageOne = writer.reserve();
  const pageTwo = writer.reserve();
  const contentOne = writer.reserve();
  const contentTwo = writer.reserve();
  const imageNum = writer.reserve();
  const fontNum = writer.reserve();
  const annotNum = writer.reserve();
  const popupNum = writer.reserve();
  const overlayFormNum = writer.reserve();
  const overlayWidgetNum = writer.reserve();

  writer.set(fontNum, {
    Type: new PdfName("Font"),
    Subtype: new PdfName("Type1"),
    BaseFont: new PdfName("Helvetica"),
  });
  writer.setStream(
    imageNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Image"),
      Width: image.width,
      Height: image.height,
      ColorSpace: new PdfName("DeviceRGB"),
      BitsPerComponent: 8,
    },
    image.data,
  );

  const annot = {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Text"),
    Rect: [150, 655, 190, 700],
    Contents: pdfStringFromText("Overlapping note HIDDEN"),
    T: pdfStringFromText("Fixture"),
    Popup: writer.ref(popupNum),
  };
  writer.set(annotNum, annot);
  writer.set(popupNum, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Popup"),
    Rect: [330, 660, 480, 740],
    Parent: writer.ref(annotNum),
  });

  writer.set(overlayWidgetNum, {
    Type: new PdfName("Annot"),
    Subtype: new PdfName("Widget"),
    FT: new PdfName("Tx"),
    Rect: [140, 657, 420, 675],
    T: pdfStringFromText("account_number"),
    V: pdfStringFromText("4111-1111-OVERLAP"),
    DA: pdfStringFromText("/F1 10 Tf 0 g"),
    F: 4,
    P: writer.ref(pageOne),
    MK: {},
  });
  writer.set(overlayFormNum, {
    Fields: [writer.ref(overlayWidgetNum)],
    DR: { Font: { F1: writer.ref(fontNum) } },
  });

  writer.setStream(
    contentOne,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: { Font: { F1: writer.ref(fontNum) }, XObject: { Im1: writer.ref(imageNum) } },
    },
    encoder.encode(`q
30 0 0 30 72 480 cm
/Im1 Do
Q
0.8 0.1 0.1 rg
100 400 260 40 re f
BT
/F1 18 Tf
1 0 0 rg
100 700 Td
(Target line one: CLASSIFIED ALPHA) Tj
0 -30 Td
(Target line two: CLASSIFIED BRAVO) Tj
0 -30 Td
0 0 0 rg
(Unrelated text that must survive: sunday market prices.) Tj
ET`),
  );

  writer.setStream(
    contentTwo,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: { Font: { F1: writer.ref(fontNum) } },
    },
    encoder.encode(`BT
/F1 14 Tf
72 700 Td
(Second page keeps CLASSIFIED CHARLIE here.) Tj
ET`),
  );

  writer.set(pageOne, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentOne),
    Resources: { Font: { F1: writer.ref(fontNum) }, XObject: { Im1: writer.ref(imageNum) } },
    Annots: [writer.ref(annotNum), writer.ref(popupNum), writer.ref(overlayWidgetNum)],
  });
  writer.set(pageTwo, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentTwo),
    Resources: { Font: { F1: writer.ref(fontNum) } },
  });
  writer.set(pagesTree, {
    Type: new PdfName("Pages"),
    Kids: [writer.ref(pageOne), writer.ref(pageTwo)],
    Count: 2,
  });
  writer.set(catalog, {
    Type: new PdfName("Catalog"),
    Pages: writer.ref(pagesTree),
    AcroForm: writer.ref(overlayFormNum),
  });
  return writer.build({ root: catalog });
}

/* ------------------------------------------------------------------ */
/* 9. Password-protected document                                      */
/* ------------------------------------------------------------------ */

export function createPasswordPdf(): Uint8Array {
  return buildFixture({
    title: "Encrypted Fixture",
    encrypt: { userPassword: FIXTURE_PASSWORD },
    pages: [
      {
        width: 612,
        height: 792,
        content: `BT
/F2 22 Tf
72 700 Td
(Encrypted Fixture) Tj
0 -36 Td
/F1 12 Tf
(This document is protected with an empty-permission user password.)
ET
`,
      },
    ],
  });
}

/* ------------------------------------------------------------------ */
/* 10. Unusually formatted text                                        */
/* ------------------------------------------------------------------ */

/**
 * Lines that do not use the default 12 pt Helvetica of the other fixtures:
 * Times Bold with tracking and a dark red fill, tracked blue Helvetica,
 * horizontally scaled and tracked Courier, green Times Italic, a plain line,
 * a mixed-style line and a diagonal line. Used to prove that line editing
 * preserves each line's own font, weight, italic, size, ink, letter spacing,
 * horizontal scale and rotation.
 */
export function createFormattedTextPdf(): Uint8Array {
  const writer = new PdfWriter();
  const catalog = writer.reserve();
  const pagesTree = writer.reserve();
  const pageNum = writer.reserve();
  const contentNum = writer.reserve();
  const fontNums = [
    writer.reserve(),
    writer.reserve(),
    writer.reserve(),
    writer.reserve(),
    writer.reserve(),
  ];
  const fontDefs: Array<[number, string]> = [
    [fontNums[0]!, "Helvetica"],
    [fontNums[1]!, "Times-Bold"],
    [fontNums[2]!, "Courier"],
    [fontNums[3]!, "Times-Italic"],
    [fontNums[4]!, "Helvetica-Bold"],
  ];
  for (const [num, base] of fontDefs) {
    writer.set(num, {
      Type: new PdfName("Font"),
      Subtype: new PdfName("Type1"),
      BaseFont: new PdfName(base),
    });
  }
  const fontResources = {
    F1: writer.ref(fontNums[0]!),
    F2: writer.ref(fontNums[1]!),
    F3: writer.ref(fontNums[2]!),
    F4: writer.ref(fontNums[3]!),
    F5: writer.ref(fontNums[4]!),
  };
  const content = `BT
/F2 17.5 Tf
1 0 0 1 72 700 Tm
0.55 0.05 0.05 rg
1.3 Tc
(System Heading in Times Bold) Tj
0 Tc
0 0 0 rg
/F1 12 Tf
1 0 0 1 72 660 Tm
0 0.25 0.75 rg
1.8 Tc
(Blue Helvetica with spacing) Tj
0 Tc
/F3 10.5 Tf
1 0 0 1 72 630 Tm
80 Tz
1.8 Tc
(Courier scaled and tracked) Tj
100 Tz
0 Tc
0 0 0 rg
/F4 13 Tf
1 0 0 1 72 600 Tm
0.2 0.45 0.2 rg
(Italic Times line) Tj
0 0 0 rg
/F1 11 Tf
1 0 0 1 72 560 Tm
(Second plain line target) Tj
/F1 12 Tf
1 0 0 1 72 520 Tm
(Mixed plain ) Tj
0.75 0.1 0.1 rg
/F5 14 Tf
(bold red) Tj
0 0 0 rg
/F1 12 Tf
( tail) Tj
ET
BT
/F1 12 Tf
0 0 0 rg
0.7071 0.7071 -0.7071 0.7071 120 350 Tm
(Rotated line on page) Tj
ET
`;
  writer.setStream(
    contentNum,
    {
      Type: new PdfName("XObject"),
      Subtype: new PdfName("Form"),
      FormType: 1,
      BBox: [0, 0, 612, 792],
      Resources: { Font: fontResources },
    },
    encoder.encode(content),
  );
  writer.set(pageNum, {
    Type: new PdfName("Page"),
    Parent: writer.ref(pagesTree),
    MediaBox: [0, 0, 612, 792],
    Contents: writer.ref(contentNum),
    Resources: {
      Font: fontResources,
      ProcSet: [new PdfName("PDF"), new PdfName("Text")],
    },
  });
  writer.set(pagesTree, { Type: new PdfName("Pages"), Kids: [writer.ref(pageNum)], Count: 1 });
  const info = writer.reserve();
  writer.set(info, { Title: pdfStringFromText("Formatted Text") });
  writer.set(catalog, { Type: new PdfName("Catalog"), Pages: writer.ref(pagesTree) });
  return writer.build({ root: catalog, info });
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export interface FixtureDefinition {
  name: string;
  describe: string;
  build: () => Uint8Array;
}

export const FIXTURES: FixtureDefinition[] = [
  { name: "simple", describe: "Single page of searchable text", build: createSimpleTextPdf },
  { name: "multipage", describe: "Six-page text document", build: () => createMultiPagePdf(6) },
  {
    name: "graphics",
    describe: "Vector shapes and an image holding rendered text pixels",
    build: createGraphicsPdf,
  },
  {
    name: "rotated-text",
    describe: "Rotated, diagonal and hidden render-mode text",
    build: createRotatedTextPdf,
  },
  {
    name: "form",
    describe: "AcroForm with text, checkbox, radio and dropdown fields",
    build: createFormPdf,
  },
  {
    name: "annotated",
    describe: "Existing highlight, square and free-text annotations",
    build: createAnnotatedPdf,
  },
  {
    name: "large",
    describe: "150-page document for virtualization and memory",
    build: () => createLargePdf(150),
  },
  {
    name: "redaction-adversarial",
    describe: "Redaction adversarial case: image text, overlapping vector, note, form field",
    build: createRedactionAdversarialPdf,
  },
  {
    name: "password",
    describe: `Standard security handler, user password "${FIXTURE_PASSWORD}"`,
    build: createPasswordPdf,
  },
  {
    name: "formatted",
    describe:
      "Unusually formatted lines: alternate faces, sizes, colours, tracking, scaling and rotation",
    build: createFormattedTextPdf,
  },
];

export function buildAllFixtures(): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const fixture of FIXTURES) out.set(fixture.name, fixture.build());
  return out;
}

export { PdfString as _PdfString, PdfRefValue as _PdfRefValue, PdfName as _PdfName };
export type { PdfDict as _PdfDict, PdfValue as _PdfValue };
