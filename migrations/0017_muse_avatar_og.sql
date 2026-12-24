-- A Muse's uploaded avatar, baked for the share image (src/avatarog.ts, src/og.ts).
-- The card draws avatars from a 48-colour palette and palette indices, never by decoding an image in the Worker, so the
-- picture is baked once when it is stored and kept here beside the bytes it came from. NULL og_idx (an avatar uploaded
-- before this migration, or one this build cannot decode) means "not baked yet": the first og.png request bakes and
-- stores it, and the card falls back to the monogram if that fails.
ALTER TABLE muse_avatars ADD COLUMN og_pal BLOB;   -- OG_AVATAR_COLORS * 3 bytes of RGB
ALTER TABLE muse_avatars ADD COLUMN og_idx BLOB;   -- deflate of OG_AVATAR_SIZE * OG_AVATAR_SIZE palette indices
ALTER TABLE muse_avatars ADD COLUMN og_at INTEGER; -- when it was baked (unix ms)
