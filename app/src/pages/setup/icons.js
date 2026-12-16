import { registerIcons } from '../../design-system'

const s = 'stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"'

// Setup icons, drawn on the 14px grid of the shared set.
registerIcons({
  bsComputer: `<svg viewBox="0 0 14 14"><rect x="2.2" y="2.6" width="9.6" height="6.6" rx="1.2" ${s}/><path d="M1 11.4h12" ${s}/></svg>`,
  bsTerminal: `<svg viewBox="0 0 14 14"><rect x="1.4" y="2.2" width="11.2" height="9.6" rx="1.6" ${s}/><path d="M4 5.6l1.8 1.4L4 8.4M7.4 8.6h2.6" ${s}/></svg>`,
  bsFolder: `<svg viewBox="0 0 14 14"><path d="M1.6 4c0-.7.5-1.2 1.2-1.2h2.6l1.3 1.4h4.5c.7 0 1.2.5 1.2 1.2v4.8c0 .7-.5 1.2-1.2 1.2H2.8c-.7 0-1.2-.5-1.2-1.2V4z" ${s}/></svg>`,
  bsGlobe: `<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.6" ${s}/><path d="M1.6 7h10.8M7 1.4c1.5 1.6 2.2 3.5 2.2 5.6S8.5 11 7 12.6C5.5 11 4.8 9.1 4.8 7S5.5 3 7 1.4z" ${s}/></svg>`,
  bsDeck: `<svg viewBox="0 0 14 14"><rect x="1.4" y="2" width="11.2" height="7.6" rx="1.2" ${s}/><path d="M7 9.6v2.6M4.8 12.2h4.4M4.2 7.2V5.8M7 7.2V4.4M9.8 7.2V5.2" ${s}/></svg>`,
  bsUpload: `<svg viewBox="0 0 14 14"><path d="M7 9V2M4.4 4.4L7 1.8l2.6 2.6M2 8.6v2.2c0 .7.5 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2V8.6" ${s}/></svg>`,
  bsCloud: `<svg viewBox="0 0 14 14"><path d="M4.2 11.2a2.8 2.8 0 01-.4-5.6 3.4 3.4 0 016.5-.6 2.6 2.6 0 01-.1 6.2H4.2z" ${s}/></svg>`,
  bsBlocked: `<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.6" ${s}/><path d="M3.1 10.9l7.8-7.8" ${s}/></svg>`,
  bsPlay: `<svg viewBox="0 0 14 14"><path d="M4.4 2.8v8.4L11 7 4.4 2.8z" ${s}/></svg>`,
})
