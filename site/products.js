export const SITE = "https://legan.app"

export const ON_FOR_EVERYONE = {
  "BOT_THREAD": false,
  "HUB": false
}

export const PRODUCTS = [
  {
    "key": "task",
    "name": "Office",
    "icon": "checkCircle",
    "line": "Track issues, projects and documents.",
    "chooseLine": "Plan projects, assign tasks and create docs and slides.",
    "address": "https://office.legan.app",
    "open": true,
    "pages": "*",
    "home": "",
    "docs": "/get-started/quickstart",
    "drafts": "*",
    "oldAddresses": [
      "https://task.legan.app"
    ],
    "stage": "Beta",
    "nextAddress": null,
    "note": null,
    "parts": []
  },
  {
    "key": "factory",
    "name": "Factory",
    "called": "the Factory",
    "icon": "project",
    "line": "Turn requirements into code with agents.",
    "address": "https://factory.legan.app",
    "open": true,
    "pages": [
      "factory",
      "requirement",
      "blueprint",
      "work-order",
      "test-case",
      "test-run",
      "feedback",
      "theme"
    ],
    "home": "/factory",
    "docs": "/software-factory",
    "drafts": [
      "factory",
      "factory-chat",
      "attempt"
    ],
    "oldAddresses": [],
    "stage": "Beta",
    "note": "Building is by invitation for now.",
    "nextAddress": null,
    "parts": []
  },
  {
    "key": "router",
    "minor": true,
    "name": "Router",
    "line": "Use your own AI, signed in on each computer.",
    "chooseLine": "Connect computers and AI accounts to run tasks.",
    "fullLine": "Use your own AI, signed in on each computer or from one hub on your own network.",
    "setting": "HUB",
    "address": "https://router.legan.app",
    "open": false,
    "ready": true,
    "pages": [
      "router"
    ],
    "home": "/router",
    "docs": "/your-computer/what-runs-where",
    "drafts": [],
    "oldAddresses": [],
    "stage": "Beta",
    "parts": [
      {
        "key": "hub",
        "name": "A hub on your own network",
        "stage": "In development",
        "setting": "HUB"
      }
    ],
    "nextAddress": null,
    "note": null
  },
  {
    "key": "bot",
    "minor": true,
    "name": "Bot",
    "line": "Send Legan work by email or Telegram, and get the result back there.",
    "chooseLine": "Send work by email or Telegram and get the result back.",
    "fullChooseLine": "Ask questions or assign work by chat, email or Telegram.",
    "fullLine": "One conversation with Legan, in the app and on Telegram. Mail you send shows in it as cards. Ask what is waiting, start work in your own words, hear when it is done.",
    "setting": "BOT_THREAD",
    "address": "https://bot.legan.app",
    "open": false,
    "ready": true,
    "pages": [
      "bot"
    ],
    "home": "/bot",
    "docs": "/channels/telegram",
    "drafts": [
      "bot"
    ],
    "oldAddresses": [],
    "stage": "Beta",
    "nextAddress": null,
    "note": null,
    "parts": []
  }
]

export const STEPS = [
  {
    "who": "You",
    "text": "ask: in the app, by email or by Telegram."
  },
  {
    "who": "Office or Factory",
    "text": "holds the work: the request, the files and the result."
  },
  {
    "who": "Legan",
    "text": "sends the work to a computer where the AI you chose is ready."
  },
  {
    "who": "Claude Code, Codex or Grok Build",
    "text": "does the work on that computer."
  },
  {
    "who": "Legan",
    "text": "tells you when the work is done, or when it needs you."
  }
]

const lineFor = (product, on) => (product.fullLine && on[product.setting] ? product.fullLine : product.line)

export const lineOf = (product, on = ON_FOR_EVERYONE) => lineFor(product, on)

export const linkOf = product => (product.open ? product.address : null)
