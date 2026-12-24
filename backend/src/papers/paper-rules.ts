import { BadRequestException } from "@nestjs/common";
import type { PaperDto } from "./paper.dto.js";

export type Pin = {
  id: string;
  itemId: string;
  offeringId: string;
  format: string;
  passageId: string | null;
};

/** `planned`: how many questions each section should have, for a paper from a template. */
export function scorePaper(
  draft: PaperDto,
  revisions: ReadonlyMap<string, Pin>,
  planned?: readonly number[],
) {
  const items = new Set<string>();
  const groups = new Set<string>();
  let total = 0;
  let toAnswer = 0;
  const issues: string[] = [];
  if (!draft.title.trim()) issues.push("Enter an examination title.");
  if (!draft.sections.length) issues.push("Add a section.");
  for (const [i, section] of draft.sections.entries()) {
    const label = section.title.trim() || `Section ${i + 1}`;
    if (!section.title.trim()) issues.push(`Name section ${i + 1}.`);
    if (section.offeringId && draft.subjects.length && !draft.subjects.includes(section.offeringId))
      throw new BadRequestException(`${label} has a subject outside the paper.`);
    const count = section.questions.length;
    const answer = section.answerCount ?? count;
    if (planned && count < planned[i])
      issues.push(`${label} has ${count} of ${planned[i]} questions.`);
    else if (!count || answer > count) issues.push(`Add more questions to ${label}.`);
    let previous: string | null = null;
    const marks = section.questions.map((q) => {
      const pin = revisions.get(q.revisionId);
      if (!pin) throw new BadRequestException("A question is unavailable for this syllabus.");
      if (items.has(pin.itemId)) throw new BadRequestException("A question can appear only once.");
      items.add(pin.itemId);
      if (
        (draft.subjects.length && !draft.subjects.includes(pin.offeringId)) ||
        (section.offeringId && section.offeringId !== pin.offeringId) ||
        (section.format && section.format !== pin.format)
      )
        throw new BadRequestException(`Question is incompatible with ${label}.`);
      if (pin.passageId && previous !== pin.passageId) {
        if (groups.has(pin.passageId))
          throw new BadRequestException("Keep each passage group together in one section.");
        groups.add(pin.passageId);
      }
      previous = pin.passageId;
      return q.marks ?? section.marks;
    });
    if (answer < count && new Set(marks).size > 1)
      throw new BadRequestException(`Optional questions in ${label} must carry equal marks.`);
    total += answer < count ? answer * marks[0] : marks.reduce((sum, n) => sum + n, 0);
    toAnswer += Math.min(answer, count);
  }
  if (items.size > 300) throw new BadRequestException("A paper can present at most 300 questions.");
  if (draft.maximum != null && draft.maximum !== total)
    issues.push("Maximum marks differ from the section total.");
  return { total, presented: items.size, toAnswer, issues };
}
