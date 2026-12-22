export function parseStock(csv) {
  return csv.trim().split('\n').slice(1).map(line => {
    const [name, quantity, threshold] = line.split(',')
    return { name, quantity: Number(quantity), threshold: Number(threshold) }
  })
}

export const totalUnits = items => items.reduce((sum, item) => sum + item.quantity, 0)
