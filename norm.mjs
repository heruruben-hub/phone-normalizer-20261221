// Fastest Phone Normalizer.
//
// One pass over the input bytes: for each line, collect its digits,
// validate a trailing extension if a letter or '#' appears, then apply
// the prefix / calling-code / trunk / length rules from the brief's
// table of 46 calling codes. Answers are written into a single output
// buffer, so there is no per-line string or regex work.
//
// Calling-code table encoding: for each code, a bitmask of the allowed
// national-number lengths (bit L set means length L is allowed), plus
// TRUNK when the country drops one leading 0 after the code, plus
// ZERO_OK for Italy (+39), whose national number may begin with 0.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const TRUNK = 8192;
const ZERO_OK = 16384;

// Two-digit calling codes, indexed by the code itself.
const T2 = new Int32Array(100);
T2[20] = TRUNK | 1792; // Egypt: 8, 9, 10
T2[27] = TRUNK | 512; // South Africa: 9
T2[30] = 1024; // Greece: 10
T2[31] = TRUNK | 512; // Netherlands: 9
T2[32] = TRUNK | 768; // Belgium: 8, 9
T2[33] = TRUNK | 512; // France: 9
T2[34] = 512; // Spain: 9
T2[39] = ZERO_OK | 4032; // Italy: 6..11, keeps a leading 0
T2[40] = TRUNK | 512; // Romania: 9
T2[41] = TRUNK | 512; // Switzerland: 9
T2[44] = TRUNK | 1536; // United Kingdom: 9, 10
T2[45] = 256; // Denmark: 8
T2[46] = TRUNK | 896; // Sweden: 7, 8, 9
T2[47] = 256; // Norway: 8
T2[48] = 512; // Poland: 9
T2[49] = TRUNK | 4032; // Germany: 6..11
T2[51] = TRUNK | 768; // Peru: 8, 9
T2[52] = 1024; // Mexico: 10
T2[55] = TRUNK | 3072; // Brazil: 10, 11
T2[56] = 512; // Chile: 9
T2[60] = TRUNK | 1792; // Malaysia: 8, 9, 10
T2[61] = TRUNK | 512; // Australia: 9
T2[64] = TRUNK | 1792; // New Zealand: 8, 9, 10
T2[65] = 256; // Singapore: 8
T2[66] = TRUNK | 768; // Thailand: 8, 9
T2[81] = TRUNK | 1536; // Japan: 9, 10
T2[82] = TRUNK | 1792; // South Korea: 8, 9, 10
T2[84] = TRUNK | 1536; // Vietnam: 9, 10
T2[86] = TRUNK | 3072; // China: 10, 11
T2[90] = TRUNK | 1024; // Turkey: 10
T2[91] = TRUNK | 1024; // India: 10
T2[92] = TRUNK | 1536; // Pakistan: 9, 10
T2[94] = TRUNK | 512; // Sri Lanka: 9

// Three-digit calling codes, indexed by the code itself.
const T3 = new Int32Array(1000);
T3[212] = TRUNK | 512; // Morocco: 9
T3[234] = TRUNK | 1280; // Nigeria: 8, 10 (not 9)
T3[254] = TRUNK | 512; // Kenya: 9
T3[351] = 512; // Portugal: 9
T3[353] = TRUNK | 896; // Ireland: 7, 8, 9
T3[380] = TRUNK | 512; // Ukraine: 9
T3[420] = 512; // Czechia: 9
T3[852] = 256; // Hong Kong: 8
T3[886] = TRUNK | 768; // Taiwan: 8, 9
T3[966] = TRUNK | 512; // Saudi Arabia: 9
T3[971] = TRUNK | 768; // United Arab Emirates: 8, 9
T3[972] = TRUNK | 768; // Israel: 8, 9

// Is buf[i..e) exactly an extension: a marker (x, ext, ext., extension
// or #, letters in any case), optional blanks, 1 to 6 digits, optional
// blanks, then the end of the line?
function extensionOk(buf, i, e) {
  let j;
  const c = buf[i];
  if (c === 35) {
    j = i + 1; // '#'
  } else {
    const l0 = c | 32; // fold a letter to lower case
    if (l0 === 120) {
      j = i + 1; // 'x'
    } else if (l0 === 101) {
      // 'e': try the longest markers first, so "extension" and "ext."
      // are not read as "ext" followed by junk.
      if (
        i + 9 <= e &&
        (buf[i + 1] | 32) === 120 && // x
        (buf[i + 2] | 32) === 116 && // t
        (buf[i + 3] | 32) === 101 && // e
        (buf[i + 4] | 32) === 110 && // n
        (buf[i + 5] | 32) === 115 && // s
        (buf[i + 6] | 32) === 105 && // i
        (buf[i + 7] | 32) === 111 && // o
        (buf[i + 8] | 32) === 110 // n
      ) {
        j = i + 9;
      } else if (
        i + 3 <= e &&
        (buf[i + 1] | 32) === 120 &&
        (buf[i + 2] | 32) === 116
      ) {
        j = i + 3; // 'ext'
        if (j < e && buf[j] === 46) j++; // the dot of 'ext.'
      } else {
        return false;
      }
    } else {
      return false;
    }
  }
  while (j < e && (buf[j] === 32 || buf[j] === 9)) j++;
  let digits = 0;
  while (j < e && buf[j] >= 48 && buf[j] <= 57) {
    j++;
    digits++;
  }
  if (digits < 1 || digits > 6) return false;
  while (j < e && (buf[j] === 32 || buf[j] === 9)) j++;
  return j === e;
}

const digits = new Uint8Array(64);

function normalize(buf) {
  const len = buf.length;
  let out = Buffer.allocUnsafe(len + 4096);
  let o = 0;
  let pos = 0;
  while (pos < len) {
    let nl = buf.indexOf(10, pos);
    if (nl === -1) nl = len;
    let e = nl;
    if (e > pos && buf[e - 1] === 13) e--; // CR of a CR LF line end

    if (o + 32 > out.length) {
      const bigger = Buffer.allocUnsafe(out.length * 2);
      out.copy(bigger, 0, 0, o);
      out = bigger;
    }

    // Steps 1-2: collect the digits of the number part, check the
    // characters, and validate/drop an extension tail if one starts.
    let n = 0; // digits collected
    let plus = 0;
    let bad = 0;
    for (let i = pos; i < e; i++) {
      const c = buf[i];
      if (c >= 48 && c <= 57) {
        if (n < 64) digits[n] = c - 48;
        n++;
      } else if (
        c === 32 || c === 9 || c === 45 || c === 46 ||
        c === 47 || c === 40 || c === 41
      ) {
        // noise: space, tab, hyphen, dot, slash, round brackets
      } else if (c === 43) {
        // '+': only one, and no digit before it
        if (plus || n > 0) { bad = 1; break; }
        plus = 1;
      } else if (
        c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
      ) {
        if (!extensionOk(buf, i, e)) bad = 1;
        break; // the tail is settled either way
      } else {
        bad = 1;
        break;
      }
    }

    // Steps 3-6 decide the answer; writeStart..writeMid is the calling
    // code and writeMid2..n the national number (a dropped trunk 0 sits
    // between them), or the whole run for a North American number.
    let ok = 0;
    let writeStart = 0;
    let writeMid = 0;
    let writeMid2 = 0;
    let leadOne = 0; // write "+1" before the digits (step 3, case 5)

    if (!bad && n > 0) {
      let start = -1; // where the calling code begins, -1 = settled
      if (plus) {
        start = 0;
      } else if (n >= 2 && digits[0] === 0 && digits[1] === 0) {
        start = 2; // 00 prefix
      } else if (n >= 3 && digits[0] === 0 && digits[1] === 1 && digits[2] === 1) {
        start = 3; // 011 prefix
      } else if (digits[0] === 0) {
        start = -1; // a trunk 0 naming no country
      } else if (n === 10 && digits[0] >= 2) {
        ok = 1; // ten digits: a North American national number
        leadOne = 1;
        writeStart = 0;
        writeMid = n;
        writeMid2 = n;
      } else {
        start = 0; // calling code and national number, no plus
      }

      if (start >= 0) {
        const rem = n - start;
        let info = 0;
        let codeLen = 0;
        if (rem >= 1 && digits[start] === 1) {
          info = 1024; // +1: length 10, no trunk
          codeLen = 1;
        } else if (rem >= 2 && T2[digits[start] * 10 + digits[start + 1]] !== 0) {
          info = T2[digits[start] * 10 + digits[start + 1]];
          codeLen = 2;
        } else if (
          rem >= 3 &&
          T3[digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2]] !== 0
        ) {
          info = T3[digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2]];
          codeLen = 3;
        }
        if (codeLen > 0) {
          let nat = start + codeLen;
          if ((info & TRUNK) !== 0 && nat < n && digits[nat] === 0) nat++;
          const natLen = n - nat;
          if (
            natLen >= 6 &&
            natLen <= 11 &&
            (info & (1 << natLen)) !== 0 &&
            (digits[nat] !== 0 || (info & ZERO_OK) !== 0) &&
            (codeLen !== 1 || digits[nat] >= 2)
          ) {
            ok = 1;
            writeStart = start;
            writeMid = start + codeLen;
            writeMid2 = nat;
          }
        }
      }
    }

    if (ok) {
      out[o++] = 43; // '+'
      if (leadOne) out[o++] = 49; // '1'
      for (let i = writeStart; i < writeMid; i++) out[o++] = 48 + digits[i];
      for (let i = writeMid2; i < n; i++) out[o++] = 48 + digits[i];
      out[o++] = 10;
    } else {
      out[o++] = 73; // I
      out[o++] = 78; // N
      out[o++] = 86; // V
      out[o++] = 65; // A
      out[o++] = 76; // L
      out[o++] = 73; // I
      out[o++] = 68; // D
      out[o++] = 10;
    }
    pos = nl + 1;
  }
  return out.subarray(0, o);
}

const inputDir =
  process.env.MAKEFUN_INPUT_DIR || process.env.INPUT_DIR || '/input';
const outputDir =
  process.env.MAKEFUN_OUTPUT_DIR || process.env.OUTPUT_DIR || '/output';

let names;
try {
  names = readdirSync(inputDir);
} catch {
  names = []; // no input directory: nothing to do, exit quietly
}
for (const name of names) {
  if (!name.endsWith('.in')) continue;
  const answer = normalize(readFileSync(inputDir + '/' + name));
  const target = outputDir + '/' + name.slice(0, -3) + '.out';
  try {
    writeFileSync(target, answer);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    mkdirSync(outputDir, { recursive: true }); // output dir not made yet
    writeFileSync(target, answer);
  }
}
