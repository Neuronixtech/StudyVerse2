/** Why a document failed for good. Everything else that goes wrong is tried again. */
export const PROBLEMS = {
  access_ended:
    "Your subscription or licence had ended when this document was made. Ask for it again.",
  logo_unavailable:
    "The stored logo of this paper is missing or damaged. Nothing was put in its place. Contact Photon Educare.",
  picture_unavailable:
    "A picture of this paper is missing or damaged. Nothing was left out. Contact Photon Educare.",
  not_english:
    "Papers are printed in English only, and this one has text in another language or a symbol that cannot be printed.",
  not_printable: "This paper could not be laid out. Contact Photon Educare.",
  failed:
    "The document could not be made. Try again, and contact Photon Educare if it fails again.",
} as const;
export type Problem = keyof typeof PROBLEMS;

/** A document that will not succeed by trying again. The message is for the log. */
export class Unprintable extends Error {
  constructor(
    readonly problem: Problem,
    message: string,
  ) {
    super(message);
  }
}
