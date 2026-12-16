import { demoDocs, docGuidelines, docTemplates } from './demo.js'

// betaDocs: documents with their versions. docTemplates and docGuidelines drive the editor and the Word export.
// A document's project is a betaProjects id and its task a state.tasks id.
export function data() {
  return { betaDocs: demoDocs(), docTemplates, docGuidelines }
}

export function fresh() {
  return { betaDocs: [], docTemplates, docGuidelines }
}
