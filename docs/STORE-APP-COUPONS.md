# Store app coupon campaign

## Customer storefront
- A dedicated section titled "كوبون تطبيق سلاح التلميذ" appears on the customer page.
- A moving promotional ticker presents:
  - A coupon that opens books for primary grades 1, 2, and 3.
  - A coupon that opens books for primary grades 4, 5, and 6.
  - A single-subject coupon priced at 20 EGP, advertised as 60% off, with valuable student gifts.
- Typography is deliberately larger and the campaign uses vivid, high-contrast colors.
- Grade coupon actions filter the primary catalog to the selected grades and scroll the visitor to the catalog.
- Public users see only active coupons. A coupon with zero stock remains visible with an out-of-stock status and cannot be selected.

## Admin management
- The admin page has a dedicated "إدارة كوبونات تطبيق سلاح التلميذ" section.
- Verified administrators can edit each coupon title and promotional text, set price and discount, manage available coupon stock, upload a cover image, and toggle public visibility.
- Coupon records live in `public.store_app_coupons`; this is separate from ordinary book stock and the legacy local coupons JSON.
- Coupon images use the existing public `store-book-covers` bucket. Upload policy requires verified admin MFA and a user-owned UUID path.
- New coupon stock defaults to zero. Set the actual stock in the admin page before customers can select a coupon.

## Initial coupon records
- `single-subject`: 20 EGP, 60% advertised discount, stock 0 until entered by admin.
- `primary-1-3`: opens grades 1–3, price not specified, stock 0 until entered by admin.
- `primary-4-6`: opens grades 4–6, price not specified, stock 0 until entered by admin.

## Deployment
- The migration and feature have been applied/validated in Supabase Staging.
- Production database migration and storefront publication are intentionally pending the final review/approval; do not claim the feature is live until both are completed.
