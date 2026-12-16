import { registerIcons } from '../../design-system'

const s = 'stroke="currentColor" stroke-width="1.31" stroke-linecap="round" stroke-linejoin="round" fill="none"'

// Setup icons, drawn on the 14px grid of the shared set.
registerIcons({
  bsComputer: `<svg viewBox="0 0 14 14"><rect x="2.2" y="2.6" width="9.6" height="6.6" rx="1.2" ${s}/><path d="M1 11.4h12" ${s}/></svg>`,
  bsDeck: `<svg viewBox="0 0 14 14"><rect x="1.4" y="2" width="11.2" height="7.6" rx="1.2" ${s}/><path d="M7 9.6v2.6M4.8 12.2h4.4M4.2 7.2V5.8M7 7.2V4.4M9.8 7.2V5.2" ${s}/></svg>`,
  bsUpload: `<svg viewBox="0 0 14 14"><path d="M7 9V2M4.4 4.4L7 1.8l2.6 2.6M2 8.6v2.2c0 .7.5 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2V8.6" ${s}/></svg>`,
  bsPlane: `<svg viewBox="0 0 14 14"><path d="M12.6 1.6L1.4 6.2l4.2 1.6 1.6 4.6 5.4-10.8zM5.6 7.8l3.6-2.8" ${s}/></svg>`,
})
