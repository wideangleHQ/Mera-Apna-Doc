-- The doctor's one additional language (ISO 639-1); English is always on. Additive, nullable.
ALTER TABLE "doctors" ADD COLUMN "additional_language" TEXT;
