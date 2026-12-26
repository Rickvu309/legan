export type OfficeToolInput = {
  id: string
  label: string
  example: string | null
  missing: string | null
  optional: boolean
  takes: readonly ('text' | 'file' | 'template' | 'document' | 'number')[]
  start?: number
  min?: number
  max?: number
}

export type OfficeTool = { id: string; name: string; result: 'Word' | 'PowerPoint'; inputs: readonly OfficeToolInput[] }

export const OFFICE_TOOLS: readonly OfficeTool[] = [
  {
    "id": "client-memo",
    "name": "Client memo from an email thread",
    "result": "Word",
    "inputs": [
      {
        "id": "thread",
        "label": "Email thread",
        "example": "From: Mai, 12 Jan\nWe can deliver by 6 March.",
        "missing": "Paste the email thread or attach it.",
        "optional": false,
        "takes": [
          "text",
          "file"
        ]
      },
      {
        "id": "reader",
        "label": "Reader",
        "example": "Finance director",
        "missing": "Name the reader.",
        "optional": false,
        "takes": [
          "text"
        ]
      },
      {
        "id": "leave-out",
        "label": "What to leave out",
        "example": "Internal rates",
        "missing": null,
        "optional": true,
        "takes": [
          "text"
        ]
      }
    ]
  },
  {
    "id": "one-page-brief",
    "name": "One-page brief from a long file",
    "result": "Word",
    "inputs": [
      {
        "id": "source",
        "label": "Source file",
        "example": null,
        "missing": "Attach the source file.",
        "optional": false,
        "takes": [
          "file"
        ]
      },
      {
        "id": "reader",
        "label": "Reader",
        "example": "Finance director",
        "missing": "Name the reader.",
        "optional": false,
        "takes": [
          "text"
        ]
      },
      {
        "id": "decision",
        "label": "Decision to make",
        "example": "Should we renew the lease?",
        "missing": "Describe the decision to make.",
        "optional": false,
        "takes": [
          "text"
        ]
      }
    ]
  },
  {
    "id": "proposal",
    "name": "Proposal from a template",
    "result": "Word",
    "inputs": [
      {
        "id": "template",
        "label": "Document template",
        "example": null,
        "missing": "Choose a document template.",
        "optional": false,
        "takes": [
          "template"
        ]
      },
      {
        "id": "notes",
        "label": "Client notes",
        "example": "Two workshops for the regional teams",
        "missing": "Add the client notes.",
        "optional": false,
        "takes": [
          "text",
          "file"
        ]
      },
      {
        "id": "scope",
        "label": "Scope and limits",
        "example": "Include training. Exclude travel.",
        "missing": "Describe the scope and limits.",
        "optional": false,
        "takes": [
          "text"
        ]
      },
      {
        "id": "fees",
        "label": "Fees",
        "example": "$4,800 for both workshops",
        "missing": null,
        "optional": true,
        "takes": [
          "text"
        ]
      }
    ]
  },
  {
    "id": "board-deck",
    "name": "Board deck from a report",
    "result": "PowerPoint",
    "inputs": [
      {
        "id": "report",
        "label": "Report",
        "example": null,
        "missing": "Attach the report or choose a Legan document.",
        "optional": false,
        "takes": [
          "document",
          "file"
        ]
      },
      {
        "id": "slides",
        "label": "Number of slides",
        "example": "6",
        "missing": "Enter a whole number of slides from 1 to 30.",
        "optional": false,
        "takes": [
          "number"
        ],
        "start": 6,
        "min": 1,
        "max": 30
      },
      {
        "id": "decisions",
        "label": "Decisions for the board",
        "example": "Approve the budget and opening date",
        "missing": "Add the decisions for the board.",
        "optional": false,
        "takes": [
          "text"
        ]
      }
    ]
  },
  {
    "id": "cong-van",
    "name": "Công văn",
    "result": "Word",
    "inputs": [
      {
        "id": "recipient",
        "label": "Recipient",
        "example": "Sở Xây dựng",
        "missing": "Name the recipient.",
        "optional": false,
        "takes": [
          "text"
        ]
      },
      {
        "id": "message",
        "label": "What the letter must say",
        "example": "Ask to move the filing date to 31 January",
        "missing": "Write what the letter must say or attach it.",
        "optional": false,
        "takes": [
          "text",
          "file"
        ]
      },
      {
        "id": "signer",
        "label": "Signer and title",
        "example": "Lê Minh An, Giám đốc, Công ty Kestrel",
        "missing": "Name the signer and their title.",
        "optional": false,
        "takes": [
          "text"
        ]
      },
      {
        "id": "number",
        "label": "Letter number",
        "example": "12/2027/CV-KC",
        "missing": null,
        "optional": true,
        "takes": [
          "text"
        ]
      }
    ]
  },
  {
    "id": "meeting-record",
    "name": "Meeting record from notes",
    "result": "Word",
    "inputs": [
      {
        "id": "notes",
        "label": "Meeting notes",
        "example": "We open on 6 March.\nLinh calls the builder.",
        "missing": "Paste the meeting notes or attach them.",
        "optional": false,
        "takes": [
          "text",
          "file"
        ]
      },
      {
        "id": "date",
        "label": "Meeting date",
        "example": "12 January",
        "missing": null,
        "optional": true,
        "takes": [
          "text"
        ]
      },
      {
        "id": "people",
        "label": "People present",
        "example": "Mai, Linh and the builder",
        "missing": null,
        "optional": true,
        "takes": [
          "text"
        ]
      }
    ]
  }
]
