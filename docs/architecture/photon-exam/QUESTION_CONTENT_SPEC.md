# Question content and scoring contracts · Phase 2 proposal

## Representation decision

| Approach | Editing and import | Validation, security and versions | Rendering, accessibility and search |
|---|---|---|---|
| HTML | Familiar editors and paste fidelity | Needs sanitization on every input, ambiguous styles and executable attributes | Flexible layout, inconsistent print and semantics, requires text extraction |
| Markdown with math | Convenient for typed text, uneven complex Word conversion | Dialects and escaping complicate migrations and nested validation | Readable text, inconsistent tables, diagrams, math speech and pagination |
| Structured JSON | Explicit editing operations, import adapters require mapping | Closed node union and versioned validation, no executable markup | Shared semantics, direct text traversal, dedicated screen and print renderers |
| Hybrid | Preserve private original and canonical JSON, derive search text and render views | One authoritative tree, version readers and disposable derivatives | Maintains source fidelity and permits independent accessible formats |

Adopt the hybrid with structured JSON as the only editable authority. Avoid dual editable HTML and JSON. Defer editor, math and extraction library choices to representative trials.

## Version 1 grammar

A document has integer v, language tag lang and ordered body. Question projections add format, optional tags, passage reference, and format-specific collections. Options and matching endpoints have unique opaque IDs and nonempty body arrays. Persist option identity and order relationally. Assemble the following transport examples from those rows. IDs shown are synthetic aliases. A case envelope joins one passage with separately versioned child items.

- Block nodes include paragraph with inline children, ordered or unordered list with arrays of blocks, table with header cells and rectangular rows of cells, figure with an approved asset reference, alt and optional caption, and display math. Support header associations and readable column labels.
- Inline nodes include text with optional marks (bold, italic, subscript, superscript), math, chemical expression and a blank ID. Math uses a bounded expression grammar for fractions, roots, powers, Greek symbols, vectors and scientific notation. Represent chemical formulae with semantic subscripts and charges or a constrained chemistry expression. Require a spoken equivalent for nontrivial expressions. Preserve source Unicode.
- A solution is a separate restricted document with ordered steps and optional figures. Option bodies support graphs, figures and formulas using the same nodes. A passage reference resolves only to the pinned context. Disallow recursive references.
- Validate exact fields and discriminators, unique IDs, cardinality, language, UTF-8, asset ownership, bounds on nodes, nesting, text, table cells, pixels and expression work. Reject arbitrary URLs, scripts, HTML, external loads, unsafe macros and unexpected fields. Escape text on output. Review embedded labels and accessible descriptions for leaked answers.
- Version readers accept known schemas only. Reject unknown versions for publication. Keep old readers and rendering fixtures. Upgrade a copy into a new draft and compare semantic output before sealing. Digest canonical JSON with deterministic key order, preserving array order and decimal strings.

## Synthetic candidate content

### Single-answer MCQ

```json
{
  "v": 1,
  "lang": "en",
  "format": "single",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Which number is even?"
        }
      ]
    }
  ],
  "options": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "7"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "12"
            }
          ]
        }
      ]
    },
    {
      "id": "o3",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "15"
            }
          ]
        }
      ]
    }
  ]
}
```

### Equation-based numerical

```json
{
  "v": 1,
  "lang": "en",
  "format": "numeric",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Find the positive root."
        }
      ]
    },
    {
      "kind": "math",
      "display": "block",
      "expression": "x^2 = 49"
    }
  ]
}
```

### Diagram MCQ

```json
{
  "v": 1,
  "lang": "en",
  "format": "single",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "How many sides does the outlined shape have?"
        }
      ]
    },
    {
      "kind": "figure",
      "asset": "fig-7",
      "alt": "Outline joining points A, B, C and back to A"
    }
  ],
  "tags": [
    "diagram"
  ],
  "options": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "2"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "3"
            }
          ]
        }
      ]
    },
    {
      "id": "o3",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "4"
            }
          ]
        }
      ]
    }
  ]
}
```

### Multiple answers

```json
{
  "v": 1,
  "lang": "en",
  "format": "multi",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Select all prime numbers."
        }
      ]
    }
  ],
  "options": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "2"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "4"
            }
          ]
        }
      ]
    },
    {
      "id": "o3",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "7"
            }
          ]
        }
      ]
    }
  ]
}
```

### Assertion and reason

```json
{
  "v": 1,
  "lang": "en",
  "format": "single",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Assertion: Ice floats in water."
        }
      ]
    },
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Reason: Ice is less dense than liquid water."
        }
      ]
    }
  ],
  "tags": [
    "assertionReason"
  ],
  "options": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Both true and the reason explains the assertion"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Both true but unrelated"
            }
          ]
        }
      ]
    },
    {
      "id": "o3",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Only assertion true"
            }
          ]
        }
      ]
    },
    {
      "id": "o4",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Only reason true"
            }
          ]
        }
      ]
    },
    {
      "id": "o5",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Both false"
            }
          ]
        }
      ]
    }
  ]
}
```

### Matching

```json
{
  "v": 1,
  "lang": "en",
  "format": "match",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Match each quantity to its unit."
        }
      ]
    }
  ],
  "left": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Time"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Length"
            }
          ]
        }
      ]
    }
  ],
  "right": [
    {
      "id": "r1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "metre"
            }
          ]
        }
      ]
    },
    {
      "id": "r2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "second"
            }
          ]
        }
      ]
    }
  ],
  "mode": "oneToOne"
}
```

### Fill in the blank

```json
{
  "v": 1,
  "lang": "en",
  "format": "blank",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "One hour equals "
        },
        {
          "kind": "blank",
          "id": "b1"
        },
        {
          "kind": "text",
          "text": " minutes."
        }
      ]
    }
  ]
}
```

### Shared case and two child questions

```json
{
  "passage": {
    "v": 1,
    "id": "case-1",
    "lang": "en",
    "body": [
      {
        "kind": "paragraph",
        "children": [
          {
            "kind": "text",
            "text": "A tank holds 8 litres. A student adds 3 litres without spilling."
          }
        ]
      }
    ]
  },
  "children": [
    {
      "v": 1,
      "lang": "en",
      "format": "numeric",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "How many litres are now in the tank?"
            }
          ]
        }
      ],
      "passage": "case-1",
      "id": "child-1"
    },
    {
      "v": 1,
      "lang": "en",
      "format": "single",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "Which operation represents this change?"
            }
          ]
        }
      ],
      "passage": "case-1",
      "id": "child-2",
      "options": [
        {
          "id": "o1",
          "body": [
            {
              "kind": "paragraph",
              "children": [
                {
                  "kind": "text",
                  "text": "Addition"
                }
              ]
            }
          ]
        },
        {
          "id": "o2",
          "body": [
            {
              "kind": "paragraph",
              "children": [
                {
                  "kind": "text",
                  "text": "Subtraction"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

### Descriptive board question

```json
{
  "v": 1,
  "lang": "en",
  "format": "descriptive",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "Explain the water cycle with a labelled diagram."
        }
      ]
    }
  ]
}
```

### Hindi academic content

```json
{
  "v": 1,
  "lang": "hi",
  "format": "single",
  "body": [
    {
      "kind": "paragraph",
      "children": [
        {
          "kind": "text",
          "text": "इनमें से कौन-सा शब्द एक रंग है?"
        }
      ]
    }
  ],
  "options": [
    {
      "id": "o1",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "लाल"
            }
          ]
        }
      ]
    },
    {
      "id": "o2",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "नदी"
            }
          ]
        }
      ]
    },
    {
      "id": "o3",
      "body": [
        {
          "kind": "paragraph",
          "children": [
            {
              "kind": "text",
              "text": "घर"
            }
          ]
        }
      ]
    }
  ]
}
```

## Audience contracts

| Contract | Allowed fields and conditions |
|---|---|
| Administrative content | Item and revision IDs, edit counter, placement, workflow, authorized source metadata and editable tree. Separate private-component reads and writes require additional grants. |
| Bank listing | Scoped ID, revision, prompt excerpt, safe thumbnail, labels, format, difficulty, status and eligibility flags. Never return raw extracted text. |
| Live learner | Attempt-local slot and option handles, authorized body and passage, opaque media handles, display order, public instructions, own responses, clock and save revisions. |
| Restricted key | Revision and typed value, normalization version and accepted variants. Accessible to authorized reviewers and server evaluation. |
| Detailed solution | Exact revision, versioned steps, restricted figure handles and permitted attribution. Separate from the key. |
| Released review | Finalized owner, correct release channel, close and disclosure checks. Return own answer, mapped correct answer, outcome and released explanation for that presentation only. |

Use distinct query projections and OpenAPI types. Deny raw relation serialization. Keep keys out of public API examples, server-rendered HTML and component streams, browser bundles, stores, offline caches, search indexes, analytics, audit metadata, errors and logs. Remove fixture answers from production learner imports. Serve authorized handles through same-origin checks with private no-store. Enforce the same gate on files, thumbnails, hidden PDF layers and accessibility text. Test nested secrets with marker values. [Delivery policy](AUTHORIZATION_SPEC.md)

## Typed answers and scoring eligibility

| Format | Submitted value and private reference value | Online gate |
|---|---|---|
| single | One option ID, one correct ID | Eligible with approved exact-choice rule |
| multi | Unique array of IDs, canonical correct set | Require exact or explicitly defined partial-credit matrix |
| numeric | Decimal string with allowed unit, accepted decimal targets or intervals | Require units, tolerance, boundary and rounding policy |
| blank | Map from each blank ID to text, accepted strings per blank | Print until normalization, alternatives and partial rules approved |
| match | List of left/right ID pairs, expected relation and reuse mode | Print until cardinality and pair scoring approved |
| descriptive | Print response area and optional private guide | Printable only. Online evaluation excluded. |

An absent response is distinct from a submitted zero. Clearing is an explicit operation. Reject duplicate IDs, unknown handles, invalid decimal syntax, non-finite values, extraneous pairs or choices outside the pinned slot. Structure tags inherit the underlying response rules. Example restricted key and solution for the synthetic numerical question follow.

```json
{"v":1,"format":"numeric","targets":["7"],"unit":null}
```

```json
{"v":1,"lang":"en","body":[{"kind":"paragraph","children":[{"kind":"text","text":"The positive square root of 49 is 7."}]}]}
```

Pin immutable option IDs per revision. Persist a bijection between stable IDs and opaque attempt handles. Shuffle once within eligible blocks, preserving shared context, statements and order-dependent choices. Disable option shuffling for references such as “both A and B” until rewritten. Derive printed labels, keys and solutions from a common ordered manifest.

Question defaults are suggestions. Resolve approved paper defaults, section overrides and explicit slot overrides in that order before freeze. Store complete effective rules per slot. Require signed correct, incorrect and unattempted marks, explicit partial bands and floors, numeric scale, rounding mode and stage, absolute or relative tolerance and zero-target handling. Compare exact decimals before display rounding unless the rule explicitly requires otherwise. Reject ambiguous bands or missing policy. Use decimal strings over the wire and exact decimal arithmetic with bounded storage. Never infer negative marks from the prototype.

Resolve counted optional slots using the frozen selection convention. Reject excess responses where the policy requires explicit choice. Record counted, skipped, blank and excluded slots distinctly. Compute maximum over legal simultaneous choices, including compulsory slots and subsection limits. Require a declared accuracy denominator. Store scorer version, rule digest, normalized response reference, applied band, item marks, section subtotals and total. [Pattern checks](EXAM_BLUEPRINT_SPEC.md)

## Rendering acceptance

Editor and bank use the same safe tree renderer and accessible text fallback. Put private review in a separate authorized pane. Runner resolves attempt media and preserves keyboard order. Question PDF and classroom layout omit private nodes by default. Key and solution PDFs resolve the same numbering, embed script-compatible approved fonts and keep steps tied to question labels. Verify contrast, text alternatives, screen-reader order, Hindi/Kannada shaping, table headings, multi-line equations, graphs, page splits and print margins against shared fixtures. Preview actual output bytes. Re-run fixtures for every schema, template or renderer change.
