CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS parts (code TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), group_code TEXT);
CREATE TABLE IF NOT EXISTS demand (
  part_code TEXT NOT NULL REFERENCES parts(code),
  period TEXT NOT NULL,              -- dạng YYYY-MM
  revenue_usd REAL DEFAULT 0, po_qty INTEGER DEFAULT 0, fc_qty INTEGER DEFAULT 0,
  do_qty INTEGER DEFAULT 0, stock_qty INTEGER DEFAULT 0,
  PRIMARY KEY (part_code, period)
);
