/**
 * The characters that papers can be printed with, as ranges of code points: those of
 * Latin and Greek, and the signs of mathematics and science that belong to no script, as
 * far as the fonts of the renderer have them. A character without a font is printed as
 * an empty box. The database (question_printable) and the finalization of a paper use the same
 * list, and tests compare them. The renderer's own tests look for each one in its fonts.
 */
const PRINTABLE = `
  9-a d 20-7e a0-2e9 2ec-377 37a-37f 384-38a 38c 38e-3a1 3a3-3e1 3f0-3ff 485-486 e3f 10fb
  1d00-1d2a 1d2c-1d77 1d79-1dca 1dfe-1efb 1f00-1f15 1f18-1f1d 1f20-1f45 1f48-1f4d 1f50-1f57 1f59
  1f5b 1f5d 1f5f-1f7d 1f80-1fb4 1fb6-1fc4 1fc6-1fd3 1fd6-1fdb 1fdd-1fef 1ff2-1ff4 1ff6-1ffe
  2000-204e 2050-2059 205b-2064 2066-2071 2074-208e 2090-209c 20a0-20b5 20b8-20ba 20bd 20bf
  20d0-20d8 20db-20df 20e1 20e4-20e6 20e8-20f0 2100-2149 214b 214d-214e 2150-2185 2189 2190-2311
  2318-2319 231c-232c 2373-2375 237a 237d 2387 2394 239b-23ae 23b2-23b5 23b7 23ce-23d0 23dc-23e1
  23e3 23e5 23e8 2422-2423 2460-2469 2500-269c 269e-26b8 26c0-26c3 26e2 2701-2704 2706-2709
  270c-2727 2729-274b 274d 274f-2752 2756 2758-275e 2761-2794 2798-27af 27b1-27be 27c2 27c5-27c6
  27d8-27de 27e0-27e3 27e6-27eb 27ee-27ff 2906-2907 290a-290b 2940-2941 2983-2984 29ce-29d5 29eb
  29fa-29fb 2a00-2a06 2a09 2a0c-2a1c 2a2f 2a3f 2a6a-2a6b 2a7d-2aa0 2aae-2aba 2af9-2afa 2b00-2b1a
  2b1f-2b24 2b31 2b33 2b53-2b54 2c60-2c77 2c79-2c7f 2e17-2e18 2e1f 2e22-2e25 2e2e 4dc0-4dff
  a708-a72b a730-a741 a746-a74b a74e-a753 a756-a757 a764-a767 a780-a783 a788-a78e a790-a791
  a7a0-a7aa a7f8-a7ff fb00-fb06 fe00-fe0f fe20-fe23 feff 1d173-1d17a 1d300-1d356 1d400-1d454
  1d456-1d49c 1d49e-1d49f 1d4a2 1d4a5-1d4a6 1d4a9-1d4ac 1d4ae-1d4b9 1d4bb 1d4bd-1d4c3
  1d4c5-1d505 1d507-1d50a 1d50d-1d514 1d516-1d51c 1d51e-1d539 1d53b-1d53e 1d540-1d544 1d546
  1d54a-1d550 1d552-1d6a5 1d6a8-1d7c9 1d7ce-1d7ff
`;

const hex = (code: string) => `\\u{${code}}`;
/** Finds a character that cannot be printed. */
export const UNPRINTABLE = new RegExp(
  `[^${PRINTABLE.trim()
    .split(/\s+/)
    .map((range) => range.split("-").map(hex).join("-"))
    .join("")}]`,
  "u",
);

/**
 * Finds a command of a formula that writes a character by its number, such as \char"0939.
 * The list above cannot tell which character that is, so papers have none of them.
 */
export const BY_NUMBER = /(?:^|[^\\])(?:\\\\)*\\@?char(?![A-Za-z@])/;
