export type Product = { key: string; pages: readonly string[] | '*'; home: string }

export const PRODUCTS: readonly Product[] = [
  {"key":"task","pages":"*","home":""},
  {"key":"factory","pages":["factory","requirement","blueprint","work-order","test-case","test-run","feedback","theme"],"home":"/factory"},
  {"key":"router","pages":["router"],"home":"/router"},
  {"key":"bot","pages":["bot"],"home":"/bot"},
]
