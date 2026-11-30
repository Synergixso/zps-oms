/**
 * SMS length and parts (DEC-111). Pure functions, shared by the DIR cost estimate, bulk SMS and the tests.
 *
 * GSM 03.38 default alphabet (GSM-7): one message holds 160 characters; a message that is split holds 153 per part
 * (7 characters of each part carry the concatenation header). Characters of the extension table (^ { } \ [ ] ~ | €)
 * count twice. Any character outside the alphabet makes the whole message UCS-2: 70 per single message, 67 per part.
 * Smartfore states "160 plain characters per credit (70 with special characters)" and "up to 306 is 2" credits,
 * consistent with the 153-character parts; 1 credit is one part to one phone. The provider sets no maximum length.
 */
const GSM_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[]~|€\f";
// Smartfore does not say which characters it treats as "plain". The estimate therefore counts only the ASCII part of
// the GSM alphabet as plain: a letter such as é (GSM-7, but not ASCII) is costed as UCS-2. This can over-estimate,
// never under-estimate, the parts a message uses.
const BASIC = new Set([...GSM_BASIC].filter((c) => c.charCodeAt(0) < 128));
const EXTENDED = new Set(GSM_EXTENDED);

export type SmsEncoding = "GSM-7" | "UCS-2";
export interface SmsSegments { encoding: SmsEncoding; characters: number; units: number; parts: number; perPart: number }

export function smsSegments(text: string): SmsSegments {
  let units = 0;
  let gsm = true;
  for (const ch of text) {
    if (BASIC.has(ch)) units += 1;
    else if (EXTENDED.has(ch)) units += 2;
    else { gsm = false; break; }
  }
  const characters = [...text].length;
  if (gsm) {
    const parts = units <= 160 ? 1 : Math.ceil(units / 153);
    return { encoding: "GSM-7", characters, units, parts: Math.max(1, parts), perPart: parts > 1 ? 153 : 160 };
  }
  // UCS-2 counts UTF-16 code units (a character outside the basic plane takes two).
  const u = text.length;
  const parts = u <= 70 ? 1 : Math.ceil(u / 67);
  return { encoding: "UCS-2", characters, units: u, parts: Math.max(1, parts), perPart: parts > 1 ? 67 : 70 };
}

/**
 * Typographic punctuation that has a plain equivalent (curly quotes, dashes, ellipsis, non-breaking space). Replacing
 * it keeps every word and figure while letting a message stay in GSM-7, which costs less than half as many parts.
 */
export function plainPunctuation(text: string): string {
  return text
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, "\"")
    .replace(/[–—‒―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/[     ]/g, " ")
    .replace(/[​﻿]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ");
}
