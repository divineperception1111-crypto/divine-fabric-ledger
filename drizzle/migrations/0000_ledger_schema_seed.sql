create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  vendor_name text not null,
  vendor_gstin text,
  invoice_number text not null,
  invoice_date date not null,
  doc_type text not null default 'tax_invoice',
  source text,
  order_ref text,
  place_of_supply text,
  taxable_amount numeric(12,2) not null default 0,
  cgst numeric(12,2) not null default 0,
  sgst numeric(12,2) not null default 0,
  igst numeric(12,2) not null default 0,
  other_charges numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  itc_eligible boolean not null default true,
  notes text,
  file_path text,
  created_at timestamptz not null default now()
);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null,
  hsn text,
  quantity numeric(12,3) not null default 1,
  unit text not null default 'pcs',
  rate numeric(12,2) not null default 0,
  taxable_amount numeric(12,2) not null default 0,
  gst_rate numeric(5,2) not null default 0,
  cgst numeric(12,2) not null default 0,
  sgst numeric(12,2) not null default 0,
  igst numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0
);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'fabric',
  supplier text,
  invoice_id uuid references public.invoices(id) on delete set null,
  purchase_date date,
  color text,
  quantity numeric(12,3) not null default 0,
  unit text not null default 'm',
  width_cm numeric(12,2),
  length_m numeric(12,3),
  cost_per_m numeric(12,2),
  total_cost numeric(12,2) not null default 0,
  area_cm2 numeric(14,2),
  cost_per_cm numeric(14,4),
  cost_per_cm2 numeric(14,4),
  image_path text,
  notes text,
  for_stash boolean not null default false,
  stash_status text not null default 'pending',
  stash_pushed_at timestamptz,
  created_at timestamptz not null default now()
);

create index invoices_date_idx on public.invoices (invoice_date);
create index materials_stash_idx on public.materials (for_stash, stash_status);

grant select, insert, update, delete on public.invoices to authenticated;
grant all on public.invoices to service_role;
grant select, insert, update, delete on public.invoice_items to authenticated;
grant all on public.invoice_items to service_role;
grant select, insert, update, delete on public.materials to authenticated;
grant all on public.materials to service_role;

alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.materials enable row level security;

create policy "owners manage invoices" on public.invoices for all to authenticated using (true) with check (true);
create policy "owners manage invoice items" on public.invoice_items for all to authenticated using (true) with check (true);
create policy "owners manage materials" on public.materials for all to authenticated using (true) with check (true);

create or replace function public.compute_material_metrics() returns trigger
language plpgsql as $$
begin
  if new.length_m is not null and new.length_m > 0 then
    if new.cost_per_m is not null and new.cost_per_m > 0 and (new.total_cost is null or new.total_cost = 0) then
      new.total_cost := round(new.cost_per_m * new.length_m, 2);
    elsif new.total_cost is not null and new.total_cost > 0 and (new.cost_per_m is null or new.cost_per_m = 0) then
      new.cost_per_m := round(new.total_cost / new.length_m, 2);
    end if;
    if new.total_cost is not null and new.total_cost > 0 then
      new.cost_per_cm := round(new.total_cost / (new.length_m * 100), 4);
    end if;
  end if;
  if new.length_m is not null and new.length_m > 0 and new.width_cm is not null and new.width_cm > 0 then
    new.area_cm2 := round(new.length_m * 100 * new.width_cm, 2);
    if new.total_cost is not null and new.total_cost > 0 then
      new.cost_per_cm2 := round(new.total_cost / (new.length_m * 100 * new.width_cm), 4);
    end if;
  end if;
  return new;
end $$;

create trigger materials_metrics before insert or update on public.materials
for each row execute function public.compute_material_metrics();

insert into public.invoices (vendor_name, vendor_gstin, invoice_number, invoice_date, doc_type, source, order_ref, place_of_supply, taxable_amount, cgst, sgst, igst, other_charges, total, itc_eligible, notes, file_path) values
('CACAO - 2025-26 (Bazar91)', '19AZZPG3285B1ZZ', 'BZR91/26-27/123', '2026-06-22', 'tax_invoice', 'bazar91', null, 'Uttar Pradesh', 21428.57, 0, 0, 1071.43, 0, 22500, true, 'Singer 4023 sewing machine + stand. IGST 5%.', 'bazar91/Sales_BZR91_26-27_123.pdf'),
('AARUSH ENTERPRISES (via Flipkart)', '07ABEFA0330N1ZO', 'FADF0G2600001093', '2025-07-05', 'tax_invoice', 'flipkart', 'OD434814436997081100', 'Delhi', 10948.21, 0, 0, 1313.79, 0, 12262, true, 'Singer FM 3223-G Electric Sewing Machine Green. IGST 12%.', 'flipkart/OD434814436997081100.pdf'),
('Flipkart India Pvt Ltd (GTA)', '07AABCF8078M1Z3', 'FAAE126000925433', '2025-07-16', 'tax_invoice', 'flipkart', 'OD434814436997081100', 'Delhi', 285.58, 25.70, 25.70, 0, 0, 336.99, true, 'GT charges for the Singer machine delivery. CGST+SGST 9%+9%.', 'flipkart/OD434814436997081100.pdf'),
('Flipkart Internet Pvt Ltd', '29AACCF0683K1ZD', 'FBF3526003653420', '2025-07-05', 'tax_invoice', 'flipkart', 'OD434814436997081100', 'Karnataka', 11.86, 0, 0, 2.14, 0, 14, true, 'Platform fee. IGST 18%.', 'flipkart/OD434814436997081100.pdf'),
('UNKONVVENTIONAL (via Flipkart)', '33AGXPL0825B1ZL', 'NUABH4G270001536', '2026-10-23', 'tax_invoice', 'flipkart', 'OD438959751753506100', 'Tamil Nadu', 4838.99, 0, 0, 871.01, 0, 5710, true, 'Gemsy 110mm fabric rotary cutter machine. IGST 18%.', 'flipkart/OD438959751753506100.pdf'),
('Flipkart India Pvt Ltd (GTA)', '29AABCF8078M1ZX', 'NBAAD27012454943', '2026-10-29', 'bill_of_supply', 'flipkart', 'OD438959751753506100', 'Karnataka', 206, 0, 0, 0, 0, 206, true, 'GT charges for the Gemsy cutter delivery. No GST charged.', 'flipkart/OD438959751753506100.pdf'),
('DeoDap (via Flipkart)', '24AALFD7390P1ZQ', 'FABKX52600317640', '2025-11-02', 'tax_invoice', 'flipkart', 'OD435886927452821100', 'Gujarat', 567.80, 0, 0, 102.20, 0, 670, true, 'Oblivion Portable Ironing Machine 1000W. IGST 18%.', 'flipkart/OD435886927452821100.pdf'),
('Flipkart India Pvt Ltd (GTA)', '06AABCF8078M1Z5', 'FAAAP26017161518', '2025-11-07', 'bill_of_supply', 'flipkart', 'OD435886927452821100', 'Haryana', 136, 0, 0, 0, 0, 136, true, 'GT charges for the ironing machine delivery. No GST charged.', 'flipkart/OD435886927452821100.pdf'),
('Rupal Colorchem Industries', '24ACUPS1907J1Z6', 'DP/01/2026-27', '2026-11-03', 'proforma', 'rupal', null, 'Gujarat', 6425, 0, 0, 1156.50, 0.50, 7582, true, 'Proforma invoice: 7 x 1kg direct dyes for fabric & elastic dyeing. IGST 18% + 0.50 round off. ADVANCE payment terms.', 'rupal/P.I._01_2026_27_DIVINE_PERCEPTION_UP.pdf'),
('Himanshu Jain (WhatsApp)', null, 'WA-HIMANSHU-2026-11-04', '2026-11-04', 'receipt', 'whatsapp', null, 'Uttar Pradesh', 1400, 35, 35, 0, 150, 1620, true, 'WhatsApp receipt: 20m x 92*104 White fabric @ Rs.70/m + 5% GST + Rs.150 delivery. Unregistered seller.', 'whatsapp/Screenshot_2026-11-04_003737.png'),
('Fab Couture', null, 'OID29869', '2026-01-08', 'order_summary', 'fabcouture', 'OID29869', 'Maharashtra', 5000, 0, 0, 250, 0, 5250, true, 'Wholesale fabric order, 21 meters total. IGST inclusive Rs.250. Tracking 2922110036750, delivered, paid via Razorpay.', 'fabcouture/Buy_Fabrics_Online_At_Wholesale_Price_India_s_1_Store.pdf'),
('Flipkart (multiple sellers)', null, 'OD437860475372350100', '2026-06-18', 'tax_invoice', 'flipkart', 'OD437860475372350100', 'Multiple', 878.80, 0, 0, 158.20, 0, 1037, false, 'Flagged personal use - excluded from GST summary by default. Contains 4 seller invoices + platform fees + GTA bills of supply (in PDF). Unflag ITC in the app if used for business.', 'flipkart/OD437860475372350100.pdf');

insert into public.invoice_items (invoice_id, description, hsn, quantity, unit, rate, taxable_amount, gst_rate, cgst, sgst, igst, total)
select i.id, x.description, x.hsn, x.qty, x.unit, x.rate, x.taxable, x.gst_rate, x.cgst, x.sgst, x.igst, x.total
from public.invoices i
join (values
  ('BZR91/26-27/123', 'Singer 4023 Sewing Machine', '8452', 1, 'pcs', 19500, 18571.43, 5, 0, 0, 928.57, 19500),
  ('BZR91/26-27/123', 'Sewing Machine Stand 15K', '8452', 1, 'pcs', 3000, 2857.14, 5, 0, 0, 142.86, 3000),
  ('FADF0G2600001093', 'Singer FM 3223-G Electric Sewing Machine Green', '84521021', 1, 'pcs', 12262, 10948.21, 12, 0, 0, 1313.79, 12262),
  ('FAAE126000925433', 'GT Charges (transport of goods)', '996519', 1, 'pcs', 336.99, 285.58, 18, 25.70, 25.70, 0, 336.99),
  ('FBF3526003653420', 'Platform Fee', '998599', 1, 'pcs', 14, 11.86, 18, 0, 0, 2.14, 14),
  ('NUABH4G270001536', 'Gemsy 220V Fabric Rotary Cutter Machine 110mm', '82130000', 1, 'pcs', 5710, 4838.99, 18, 0, 0, 871.01, 5710),
  ('NBAAD27012454943', 'GT Charges (transport of goods)', '996511', 1, 'pcs', 206, 206, 0, 0, 0, 0, 206),
  ('FABKX52600317640', 'Oblivion Portable Ironing Machine 1000W Garment Steamer', '851640', 1, 'pcs', 670, 567.80, 18, 0, 0, 102.20, 670),
  ('FAAAP26017161518', 'GT Charges (transport of goods)', '996511', 1, 'pcs', 136, 136, 0, 0, 0, 0, 136),
  ('DP/01/2026-27', 'Direct Yellow 11 Dye (1kg bag)', null, 1, 'kg', 400, 400, 18, 0, 0, 72, 472),
  ('DP/01/2026-27', 'Direct Yellow 132 Dye (1kg bag)', null, 1, 'kg', 950, 950, 18, 0, 0, 171, 1121),
  ('DP/01/2026-27', 'Direct Red 239 Dye (1kg bag)', null, 1, 'kg', 1050, 1050, 18, 0, 0, 189, 1239),
  ('DP/01/2026-27', 'Direct Red 80 Dye (1kg bag)', null, 1, 'kg', 1075, 1075, 18, 0, 0, 193.50, 1268.50),
  ('DP/01/2026-27', 'Direct Blue 80 Dye (1kg bag)', null, 1, 'kg', 1200, 1200, 18, 0, 0, 216, 1416),
  ('DP/01/2026-27', 'Direct Blue 86 Dye (1kg bag)', null, 1, 'kg', 500, 500, 18, 0, 0, 90, 590),
  ('DP/01/2026-27', 'Direct Black 19 Dye (1kg bag)', null, 1, 'kg', 1250, 1250, 18, 0, 0, 225, 1475),
  ('WA-HIMANSHU-2026-11-04', '92*104 White Cotton Fabric', null, 20, 'm', 70, 1400, 5, 35, 35, 0, 1470),
  ('OID29869', 'Off White Cotton Schiffli Fabric (2.2m)', null, 2.2, 'm', 350, 733.33, 5, 0, 0, 36.67, 770),
  ('OID29869', 'Off White Chikankari Fabric (2.2m)', null, 2.2, 'm', 350, 733.33, 5, 0, 0, 36.67, 770),
  ('OID29869', 'Lemon Chikankari Fabric (2.2m)', null, 2.2, 'm', 350, 733.33, 5, 0, 0, 36.67, 770),
  ('OID29869', 'Off White Chikankari Print Fabric (2.2m)', null, 2.2, 'm', 350, 733.33, 5, 0, 0, 36.67, 770),
  ('OID29869', 'White Cotton Chikankari Fabric (2.2m)', null, 2.2, 'm', 350, 733.33, 5, 0, 0, 36.67, 770),
  ('OID29869', 'Purple Modal Fabric (2m)', null, 2, 'm', 140, 266.67, 5, 0, 0, 13.33, 280),
  ('OID29869', 'Peacock Green Modal Fabric (2m)', null, 2, 'm', 140, 266.67, 5, 0, 0, 13.33, 280),
  ('OID29869', 'Chanderi Fabric (2m)', null, 2, 'm', 140, 266.67, 5, 0, 0, 13.33, 280),
  ('OID29869', 'Cream Modal Fabric (2m)', null, 2, 'm', 140, 266.67, 5, 0, 0, 13.33, 280),
  ('OID29869', 'Lemon Modal Fabric (2m)', null, 2, 'm', 140, 266.67, 5, 0, 0, 13.33, 280),
  ('OD437860475372350100', 'Aroma NB120 Bluetooth Neckband (IGNIS INFRA-TECH, GSTIN 19AAFCI3811D1ZV)', '85183000', 1, 'pcs', 158, 133.89, 18, 0, 0, 24.11, 158),
  ('OD437860475372350100', 'HangingHues Artificial Leaves + LED String Light (DECOR DAZZLE, GSTIN 06AEFPI4278F1ZK)', '6702', 1, 'pcs', 120, 101.69, 18, 0, 0, 18.31, 120),
  ('OD437860475372350100', 'johnpower 500W Mini Hotplate Heater (JOHNPOWER, GSTIN 07AJMPJ5804G1Z7)', '85166000', 1, 'pcs', 544, 461.02, 18, 0, 0, 82.98, 544),
  ('OD437860475372350100', 'MAK Compact Noise Cancellation Mic (MAK CELLPHONES, GSTIN 07AAKCM9347H1Z0)', '85181000', 1, 'pcs', 215, 182.20, 18, 0, 0, 32.80, 215)
) as x(invoice_number, description, hsn, qty, unit, rate, taxable, gst_rate, cgst, sgst, igst, total)
  on x.invoice_number = i.invoice_number;

insert into public.materials (name, category, supplier, invoice_id, purchase_date, color, quantity, unit, length_m, cost_per_m, total_cost, notes, for_stash)
select x.name, x.category, x.supplier, i.id, x.purchase_date, x.color, x.quantity, x.unit, x.length_m, x.cost_per_m, x.total_cost, x.notes, x.for_stash
from (values
  ('92*104 White Cotton Fabric', 'fabric', 'Himanshu Jain (WhatsApp)', 'WA-HIMANSHU-2026-11-04', '2026-11-04'::date, 'White', 20, 'm', 20, 70, 1400, '92*104 count cotton, undyed. For undergarment shop. Receipt is a WhatsApp screenshot.', true),
  ('Off White Cotton Schiffli Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Off White', 2.2, 'm', 2.2, 350, 770, 'SKU 100256315J. Wholesale order OID29869.', true),
  ('Off White Chikankari Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Off White', 2.2, 'm', 2.2, 350, 770, 'SKU 100256315G. Wholesale order OID29869.', true),
  ('Lemon Chikankari Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Lemon', 2.2, 'm', 2.2, 350, 770, 'SKU 100256315C. Wholesale order OID29869.', true),
  ('Off White Chikankari Print Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Off White', 2.2, 'm', 2.2, 350, 770, 'SKU 100256315A. Wholesale order OID29869.', true),
  ('White Cotton Chikankari Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'White', 2.2, 'm', 2.2, 350, 770, 'SKU 10025881S. Wholesale order OID29869.', true),
  ('Purple Modal Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Purple', 2, 'm', 2, 140, 280, 'SKU 100211222E. Wholesale order OID29869.', true),
  ('Peacock Green Modal Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Peacock Green', 2, 'm', 2, 140, 280, 'SKU 100224628P. Wholesale order OID29869.', true),
  ('Chanderi Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, null, 2, 'm', 2, 140, 280, 'SKU 10019419A. Wholesale order OID29869.', true),
  ('Cream Modal Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Cream', 2, 'm', 2, 140, 280, 'SKU 100224628M. Wholesale order OID29869.', true),
  ('Lemon Modal Fabric', 'fabric', 'Fab Couture', 'OID29869', '2026-01-08'::date, 'Lemon', 2, 'm', 2, 140, 280, 'SKU 100224628F. Wholesale order OID29869.', true),
  ('Direct Yellow 11 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Yellow', 1, 'kg', null, null, 400, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Yellow 132 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Yellow', 1, 'kg', null, null, 950, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Red 239 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Red', 1, 'kg', null, null, 1050, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Red 80 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Red', 1, 'kg', null, null, 1075, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Blue 80 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Blue', 1, 'kg', null, null, 1200, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Blue 86 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Blue', 1, 'kg', null, null, 500, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Direct Black 19 Dye', 'dye', 'Rupal Colorchem Industries', 'DP/01/2026-27', '2026-11-03'::date, 'Black', 1, 'kg', null, null, 1250, 'Direct dye for fabric/elastic dyeing. 1kg bag.', false),
  ('Foldover Elastic (undyed)', 'elastic', null, null, null, 'Undyed', 1000, 'm', 1000, null, 0, '1000m roll, undyed. Receipt pending - add cost when the bill arrives.', true),
  ('Strap Elastic (undyed)', 'elastic', null, null, null, 'Undyed', 1000, 'm', 1000, null, 0, '1000m roll, undyed. Receipt pending - add cost when the bill arrives.', true)
) as x(name, category, supplier, invoice_number, purchase_date, color, quantity, unit, length_m, cost_per_m, total_cost, notes, for_stash)
left join public.invoices i on x.invoice_number = i.invoice_number;