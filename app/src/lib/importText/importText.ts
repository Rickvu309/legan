export class ImportEncodingError extends Error {}

export function decodeImport(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
      : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch (cause) {
    throw new ImportEncodingError('Legan can’t read the letters in this file. Save your sheet again as CSV in UTF-8 (in Excel: “CSV UTF-8”), then choose the new file.', { cause })
  }
}
