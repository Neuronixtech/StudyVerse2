import { ApiProperty } from "@nestjs/swagger";
import { DocumentChoice } from "./document.dto.js";

const instant = { type: String, format: "date-time", nullable: true } as const;
export class PaperDocumentView extends DocumentChoice {
  @ApiProperty({
    type: String,
    format: "uuid",
    nullable: true,
    description: "Null until somebody asked for the document.",
  })
  id!: string | null;
  @ApiProperty({
    enum: ["NONE", "WAITING", "READY", "FAILED"],
    description: "A READY document never changes. A FAILED one can be asked for again.",
  })
  status!: string;
  @ApiProperty({ type: String, nullable: true, description: "Why it failed." })
  problem!: string | null;
  @ApiProperty({ type: Number, nullable: true }) pages!: number | null;
  @ApiProperty({ type: Number, nullable: true }) bytes!: number | null;
  @ApiProperty(instant) requestedAt!: string | null;
  @ApiProperty(instant) finishedAt!: string | null;
}
export class PaperDocuments {
  @ApiProperty({
    type: Boolean,
    description: "False when this server is not set up to make documents.",
  })
  available!: boolean;
  @ApiProperty({
    type: [String],
    description:
      "Why no document of this paper can ever be made: text in another language, in a paper finalized before that was checked. Empty for every other paper.",
  })
  problems!: string[];
  @ApiProperty({ type: [PaperDocumentView], description: "Every document this paper can have." })
  items!: PaperDocumentView[];
}
