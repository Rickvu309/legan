export type Product = { key: string; name: string; pages: readonly string[] | '*'; home: string; open: boolean }

export const PRODUCTS: readonly Product[] = [
  {"key":"task","name":"Task","pages":"*","home":"","open":true},
  {"key":"factory","name":"Factory","pages":["factory","requirement","blueprint","work-order","test-case","test-run","feedback","theme"],"home":"/factory","open":true},
  {"key":"router","name":"Router","pages":["router"],"home":"/router","open":false},
  {"key":"bot","name":"Bot","pages":["bot"],"home":"/bot","open":false},
]
