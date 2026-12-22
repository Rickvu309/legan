# Stock room

Counts what the shop has on the shelf. `data/stock.csv` holds one line per item: name, quantity, threshold.

- `npm test` checks the reader and the total.
- `npm run low-stock` checks the list of items to reorder.
