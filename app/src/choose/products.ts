export const PRODUCTS = [
  {"key":"task","name":"Office","icon":"checkCircle","line":"Plan projects, assign tasks and create docs and slides.","home":"","stage":"Beta","minor":false},
  {"key":"factory","name":"Factory","icon":"project","line":"Turn requirements into code with agents.","home":"/factory","stage":"Beta","minor":false},
  {"key":"router","name":"Router","icon":"router","line":"Connect computers and AI accounts to run tasks.","home":"/router","stage":"Beta","minor":true},
] as const

export const SHORTCUTS = [
  {"key":"bot","name":"Bot","line":"Ask questions or assign work by chat, email or Telegram.","home":"/bot","stage":"Beta","minor":true},
] as const
