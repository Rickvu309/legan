import { demoDocs, docGuidelines, docProjects, docTemplates } from './demo.js'

// betaDocs: documents with their versions. docTemplates and docGuidelines drive the editor and the Word export.
// docProjects stands in for state.betaProjects when the projects area is absent.
export function data() {
  return { betaDocs: demoDocs(), docTemplates, docGuidelines, docProjects }
}

export function fresh() {
  return { betaDocs: [], docTemplates, docGuidelines, docProjects: [] }
}
