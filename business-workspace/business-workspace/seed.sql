-- Dữ liệu MẪU để xem thử giao diện. Xóa khi nhập dữ liệu thật.
INSERT OR IGNORE INTO customers (id,name) VALUES (1,'SAMSUNG'),(2,'LG'),(3,'SONY'),(4,'BOSCH'),(5,'JBL');
INSERT OR IGNORE INTO parts (code,customer_id,group_code) VALUES ('SPK-001',1,'T'),('SPK-002',2,'T'),('SPK-003',3,'U'),('SPK-004',4,'U'),('SPK-005',5,'P');
INSERT OR REPLACE INTO demand (part_code,period,revenue_usd,po_qty,fc_qty,do_qty,stock_qty) VALUES
('SPK-001','2025-09',420000,120000,80000,110000,95000),
('SPK-002','2025-09',380000,100000,70000,90000,85000),
('SPK-003','2025-09',360000,90000,65000,85000,70000),
('SPK-004','2025-09',310000,85000,60000,75000,60000),
('SPK-005','2025-09',280000,75000,55000,70000,50000);
