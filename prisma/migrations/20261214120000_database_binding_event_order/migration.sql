CREATE TABLE "DatabaseBinding" (
    "id" INTEGER NOT NULL DEFAULT 1 PRIMARY KEY CHECK ("id" = 1),
    "subject" TEXT NOT NULL
);

-- Existing cursors stay valid. Serialize writers (including QR) for this tenant
-- and advance by one representable millisecond even inside the same transaction.
CREATE FUNCTION public.brubar_sync_clock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous_time timestamp(3);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW."establishmentId"));
  SELECT "createdAt" INTO previous_time FROM public."SyncChange"
    WHERE "establishmentId" = NEW."establishmentId"
    ORDER BY "createdAt" DESC LIMIT 1;
  NEW."createdAt" := greatest(NEW."createdAt", previous_time + interval '1 millisecond');
  RETURN NEW;
END;
$$;

CREATE TRIGGER brubar_sync_clock BEFORE INSERT ON "SyncChange"
FOR EACH ROW EXECUTE FUNCTION public.brubar_sync_clock();
