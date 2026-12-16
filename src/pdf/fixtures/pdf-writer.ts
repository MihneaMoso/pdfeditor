/**
 * A tiny, dependency-free PDF writer used to build synthetic test fixtures.
 *
 * It is not a general PDF library: it exists so that the test suite can create
 * deterministic, private-data-free PDFs (text, graphics, forms, annotations,
 * rotated text, encryption) without shipping binary blobs or downloading
 * documents.
 */

/* ------------------------------------------------------------------ */
/* Value model                                                        */
/* ------------------------------------------------------------------ */

/** A PDF string that must be encrypted at assembly time. */
export class PdfString {
  readonly bytes: Uint8Array;
  readonly preferHex: boolean;

  constructor(bytes: Uint8Array, preferHex = false) {
    this.bytes = bytes;
    this.preferHex = preferHex;
  }
}

export type PdfValue =
  | number
  | boolean
  | null
  | PdfRefValue
  | PdfString
  | PdfName
  | readonly PdfValue[]
  | PdfDict;

export class PdfRefValue {
  readonly num: number;

  constructor(num: number) {
    this.num = num;
  }
}

export class PdfName {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }
}

export type PdfDict = { [key: string]: PdfValue | undefined };

/* ------------------------------------------------------------------ */
/* Escaping                                                            */
/* ------------------------------------------------------------------ */

function escapePdfBytes(data: Uint8Array): string {
  let out = "";
  for (const byte of data) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte < 32 || byte > 126) {
      out += `\\${byte.toString(8).padStart(3, "0")}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function toHex(data: Uint8Array): string {
  let out = "<";
  for (const byte of data) out += byte.toString(16).padStart(2, "0");
  return `${out}>`;
}

export function pdfStringFromText(text: string): PdfString {
  return new PdfString(new TextEncoder().encode(text));
}

/* ------------------------------------------------------------------ */
/* Serializer                                                         */
/* ------------------------------------------------------------------ */

export type ObjectCipher = (objNum: number, genNum: number, plain: Uint8Array) => Uint8Array;

function serialize(value: PdfValue, cipher: ObjectCipher | null, objNum: number): string {
  if (value === null) return "null";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof PdfName) return `/${value.name}`;
  if (value instanceof PdfRefValue) return `${value.num} 0 R`;
  if (value instanceof PdfString) {
    const bytes = cipher === null ? value.bytes : cipher(objNum, 0, value.bytes);
    return value.preferHex || bytes.some((b) => b < 32 || b > 126)
      ? toHex(bytes)
      : `(${escapePdfBytes(bytes)})`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => serialize(item, cipher, objNum)).join(" ")}]`;
  }
  const parts: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    parts.push(`/${key} ${serialize(item, cipher, objNum)}`);
  }
  return `<< ${parts.join(" ")} >>`;
}

/* ------------------------------------------------------------------ */
/* MD5 (needed by the standard security handler)                      */
/* ------------------------------------------------------------------ */

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
];

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296),
);

export function md5(input: Uint8Array): Uint8Array {
  const message = new Uint8Array(Math.ceil((input.length + 8) / 64) * 64);
  message.set(input);
  message[input.length] = 0x80;
  const bitLength = input.length * 8;
  const view = new DataView(message.buffer);
  view.setUint32(message.length - 8, bitLength >>> 0, true);
  view.setUint32(message.length - 4, Math.floor(bitLength / 4294967296), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

  for (let chunk = 0; chunk < message.length; chunk += 64) {
    const m = Array.from({ length: 16 }, (_, i) => view.getUint32(chunk + i * 4, true));
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      f = (f + a + MD5_K[i] + m[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(f, MD5_S[i])) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

/* ------------------------------------------------------------------ */
/* RC4 (standard security handler, V=1)                               */
/* ------------------------------------------------------------------ */

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let x = 0;
  let y = 0;
  for (let i = 0; i < data.length; i++) {
    x = (x + 1) & 0xff;
    y = (y + s[x]) & 0xff;
    const tmp = s[x];
    s[x] = s[y];
    s[y] = tmp;
    out[i] = data[i] ^ s[(s[x] + s[y]) & 0xff];
  }
  return out;
}

const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword(password: string): Uint8Array {
  const bytes = new TextEncoder().encode(password).slice(0, 32);
  const out = new Uint8Array(32);
  out.set(bytes);
  out.set(PAD.subarray(0, 32 - bytes.length), bytes.length);
  return out;
}

/** Algorithm 3.3 of the PDF spec: the /O entry. */
function computeOEntry(ownerPassword: string, userPassword: string): Uint8Array {
  const padded = padPassword(ownerPassword);
  const hash = md5(padded);
  const key = hash.slice(0, 5);
  return rc4(key, padPassword(userPassword));
}

/**
 * Algorithm 3.2: the file's encryption key.
 *
 * MD5 of the padded user password, the /O entry, the 4-byte little-endian /P
 * value and the first element of the file identifier. For revision 2 the loop
 * of 50 iterations that revisions ≥ 3 require is skipped and n = 5 bytes.
 */
function computeEncryptionKey(
  userPassword: string,
  oEntry: Uint8Array,
  permissions: number,
  fileId: Uint8Array,
): Uint8Array {
  const material = new Uint8Array(32 + 32 + 4 + fileId.length);
  material.set(padPassword(userPassword), 0);
  material.set(oEntry, 32);
  const view = new DataView(material.buffer);
  view.setInt32(64, permissions, true);
  material.set(fileId, 68);
  return md5(material).slice(0, 5);
}

/** Algorithm 3.5 (revision 2): the /U entry. */
function computeUEntry(encryptionKey: Uint8Array): Uint8Array {
  return rc4(encryptionKey, PAD);
}

/**
 * Algorithm 3.2 step 10: the per-object encryption key.
 *
 * The encryption key, then the object number's low three bytes and the
 * generation number's low two bytes, each little-endian.
 */
function objectKey(encryptionKey: Uint8Array, objNum: number, genNum: number): Uint8Array {
  const material = new Uint8Array(encryptionKey.length + 5);
  material.set(encryptionKey, 0);
  material[encryptionKey.length] = objNum & 0xff;
  material[encryptionKey.length + 1] = (objNum >> 8) & 0xff;
  material[encryptionKey.length + 2] = (objNum >> 16) & 0xff;
  material[encryptionKey.length + 3] = genNum & 0xff;
  material[encryptionKey.length + 4] = (genNum >> 8) & 0xff;
  return md5(material).slice(0, Math.min(16, encryptionKey.length + 5));
}

/* ------------------------------------------------------------------ */
/* Writer                                                             */
/* ------------------------------------------------------------------ */

export type PdfStreamValue = { readonly dict: PdfDict; readonly data: Uint8Array };

export class PdfWriter {
  private slots: (PdfDict | PdfStreamValue | null)[] = [null]; // 1-indexed

  reserve(): number {
    this.slots.push(null);
    return this.slots.length - 1;
  }

  get nextObjectNumber(): number {
    return this.slots.length;
  }

  set(num: number, dict: PdfDict): number {
    this.slots[num] = dict;
    return num;
  }

  setStream(num: number, dict: PdfDict, data: Uint8Array): number {
    this.slots[num] = { dict, data };
    return num;
  }

  ref(num: number): PdfRefValue {
    return new PdfRefValue(num);
  }

  /** A well-known object number shortcut. */
  name(value: string): PdfName {
    return new PdfName(value);
  }

  dict(entries: PdfDict): PdfDict {
    return entries;
  }

  build(options: {
    root: number;
    info?: number;
    encrypt?: { userPassword: string; ownerPassword?: string; permissions?: number };
  }): Uint8Array {
    const permissions = options.encrypt?.permissions ?? -44;
    const encryptObjectNumber = options.encrypt ? this.reserve() : -1;
    const fileId = new Uint8Array(16);
    for (let i = 0; i < 16; i++) fileId[i] = (i * 37 + 11) & 0xff;

    let encryptionKey: Uint8Array | null = null;
    let oEntry: Uint8Array | null = null;
    let uEntry: Uint8Array | null = null;
    if (options.encrypt) {
      const encrypt = options.encrypt;
      const ownerPassword = encrypt.ownerPassword ?? encrypt.userPassword;
      oEntry = computeOEntry(ownerPassword, encrypt.userPassword);
      encryptionKey = computeEncryptionKey(encrypt.userPassword, oEntry, permissions, fileId);
      uEntry = computeUEntry(encryptionKey);
    }

    const cipher: ObjectCipher | null = options.encrypt
      ? (objNum, genNum, plain) => {
          if (encryptionKey === null) {
            throw new Error("encryption key not derived");
          }
          return rc4(objectKey(encryptionKey, objNum, genNum), plain);
        }
      : null;

    // Written as bytes, not a string: the binary comment must not be UTF-8 encoded.
    const headerBytes = new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
    ]);
    const headerLength = headerBytes.length;
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [0];
    let offset = headerLength;

    const pushText = (text: string): void => {
      const bytes = new TextEncoder().encode(text);
      chunks.push(bytes);
      offset += bytes.length;
    };

    const writeObjectRaw = (num: number, dict: PdfDict): void => {
      offsets[num] = offset;
      pushText(`${num} 0 obj\n${serialize(dict, null, num)}\nendobj\n`);
    };

    const writeObject = (num: number, slot: PdfDict | PdfStreamValue | null): void => {
      offsets[num] = offset;
      pushText(`${num} 0 obj\n`);
      if (slot === null) {
        pushText("null\n");
      } else if ("data" in slot) {
        const stream = slot as PdfStreamValue;
        const dict: PdfDict = { ...stream.dict, Length: stream.data.length };
        pushText(`${serialize(dict, cipher, num)}\nstream\n`);
        const payload = cipher === null ? stream.data : cipher(num, 0, stream.data);
        chunks.push(payload);
        offset += payload.length;
        pushText("\nendstream\n");
      } else {
        pushText(`${serialize(slot as PdfDict, cipher, num)}\n`);
      }
      pushText("endobj\n");
    };

    for (let num = 1; num < this.slots.length; num++) {
      if (num === encryptObjectNumber) continue;
      writeObject(num, this.slots[num]);
    }

    let encryptRef: PdfRefValue | null = null;
    if (options.encrypt && oEntry !== null && uEntry !== null) {
      const encryptDict: PdfDict = {
        Filter: new PdfName("Standard"),
        V: 1,
        R: 2,
        Length: 40,
        P: permissions, // print, copy, annotate and fill forms allowed
        O: new PdfString(oEntry, true),
        U: new PdfString(uEntry, true),
      };
      // ISO 32000 §7.6.3.2: strings inside the /Encrypt dictionary are never
      // themselves encrypted, so this object is written without the cipher.
      writeObjectRaw(encryptObjectNumber, encryptDict);
      encryptRef = new PdfRefValue(encryptObjectNumber);
    }

    const xrefStart = offset;
    const size = this.slots.length;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let num = 1; num < size; num++) {
      xref += `${String(offsets[num]).padStart(10, "0")} 00000 n \n`;
    }

    let trailer = `trailer\n<< /Size ${size} /Root ${options.root} 0 R`;
    if (options.info !== undefined) trailer += ` /Info ${options.info} 0 R`;
    if (encryptRef !== null) {
      trailer += ` /Encrypt ${encryptRef.num} 0 R /ID [${toHex(fileId)}${toHex(fileId)}]`;
    }
    trailer += " >>\n";
    pushText(xref);
    pushText(trailer);
    pushText(`startxref\n${xrefStart}\n%%EOF\n`);

    const total = headerLength + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Uint8Array(total);
    out.set(headerBytes, 0);
    let written = headerLength;
    for (const chunk of chunks) {
      out.set(chunk, written);
      written += chunk.length;
    }
    return out;
  }
}
/** Test-only: expose the security-handler internals. */
export function _debugInternals() {
  return { padPassword, computeOEntry, computeUEntry, objectKey, PAD };
}
