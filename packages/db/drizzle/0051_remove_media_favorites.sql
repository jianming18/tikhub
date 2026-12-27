CREATE OR REPLACE FUNCTION clear_detached_media_organization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.media_file_tags WHERE user_id = OLD.user_id AND media_file_id = OLD.id;
  NEW.folder_id := NULL;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP INDEX "media_files_user_favorite_idx";--> statement-breakpoint
ALTER TABLE "media_files" DROP COLUMN "is_favorite";