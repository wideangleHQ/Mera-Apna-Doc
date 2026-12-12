-- Investigation catalogue for test orders. Additive only: a new table, one nullable column and an index.
CREATE TABLE "test_catalog_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "test_catalog_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "test_catalog_items_name_lower_key" ON "test_catalog_items" (lower("name"));

-- Starter list of common investigations. Clinical owners can add or deactivate rows; nothing else reads these names.
INSERT INTO "test_catalog_items" ("name") VALUES
  ('Complete Blood Count (CBC)'), ('Hemoglobin'), ('ESR'), ('Blood Sugar - Fasting'), ('Blood Sugar - Post Prandial'),
  ('Random Blood Sugar'), ('HbA1c'), ('Lipid Profile'), ('Liver Function Test (LFT)'), ('Kidney Function Test (KFT)'),
  ('Serum Creatinine'), ('Blood Urea'), ('Serum Electrolytes'), ('Thyroid Profile (T3, T4, TSH)'), ('TSH'),
  ('Vitamin D (25-OH)'), ('Vitamin B12'), ('Serum Calcium'), ('Uric Acid'), ('C-Reactive Protein (CRP)'),
  ('Urine Routine and Microscopy'), ('Urine Culture and Sensitivity'), ('Stool Routine'), ('Dengue NS1 Antigen'),
  ('Malaria Antigen'), ('Widal Test'), ('Chest X-Ray'), ('X-Ray Knee Joint'), ('X-Ray Spine'),
  ('Ultrasound Abdomen'), ('ECG'), ('2D Echo'), ('MRI Knee'), ('MRI Spine'), ('CT Scan Head');

ALTER TABLE "test_request_items" ADD COLUMN "catalog_item_id" UUID;
ALTER TABLE "test_request_items"
  ADD CONSTRAINT "test_request_items_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id")
  REFERENCES "test_catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "test_request_items_catalog_item_id_idx" ON "test_request_items"("catalog_item_id");
