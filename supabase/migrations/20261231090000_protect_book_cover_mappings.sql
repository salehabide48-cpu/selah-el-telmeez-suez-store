-- Keep shared book-cover mappings from being deleted accidentally.
-- Cover files are stored separately in Supabase Storage; this protects the
-- product_id -> image_url records used by the storefront.
drop policy if exists "Verified admins can delete book covers" on public.store_book_covers;
revoke delete on table public.store_book_covers from authenticated;
