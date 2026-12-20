alter table public.store_book_covers
  drop constraint if exists store_book_covers_product_id_fkey;

alter table public.store_book_covers
  alter column product_id type text using product_id::text;
