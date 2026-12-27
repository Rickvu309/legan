export type Product = { key: string; name: string; title: string; pages: readonly string[] | '*'; home: string; open: boolean }

export const PRODUCTS: readonly Product[] = [
  {"key":"task","name":"Office","title":"Legan Office","pages":"*","home":"","open":true},
  {"key":"factory","name":"Factory","title":"Legan Factory","pages":["factory","requirement","blueprint","work-order","test-case","test-run","feedback","theme"],"home":"/factory","open":true},
  {"key":"router","name":"Router","title":"Legan Router","pages":["router"],"home":"/router","open":false},
  {"key":"bot","name":"Bot","title":"Legan Bot","pages":["bot"],"home":"/bot","open":false},
]
