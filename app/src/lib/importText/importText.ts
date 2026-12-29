class ImportEncodingError extends Error {}

export function decodeImport(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
      : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch (cause) {
    throw new ImportEncodingError('Legan can’t read the letters in this file. Save the original again in UTF-8 (in Excel: “CSV UTF-8”), then choose the new file.', { cause })
  }
}

export async function readImport(file: Pick<File, 'arrayBuffer'>): Promise<{ text: string } | { error: string }> {
  try {
    return { text: decodeImport(new Uint8Array(await file.arrayBuffer())) }
  } catch (error) {
    return { error: error instanceof ImportEncodingError ? error.message : 'Legan couldn’t open this file. Choose it again.' }
  }
}
