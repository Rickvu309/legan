const KEY = /(?<![\p{L}\p{N}-])((?=\d*[A-Z])[A-Z0-9]{1,5}-\d{1,6})(?![\p{L}\p{N}]|-[\p{L}\p{N}])/u

export const splitKeys = (text: string): string[] => text.split(KEY)
