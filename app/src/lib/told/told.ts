const told = new WeakSet<object>()

export const markTold = (change: object): void => { told.add(change) }
export const wasTold = (change: object): boolean => told.has(change)
