ALTER TABLE "documents" ADD COLUMN "ocr_text" text;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_ocr_text" CHECK (length("ocr_text") <= 200000);
