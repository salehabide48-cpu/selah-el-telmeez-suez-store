# Class A VIP Loyalty Campaign — Pinned Contract

This file is the canonical product/UX contract for the Class A VIP campaign. Keep it separate from the ordinary teacher/student rewards program (vouchers and bullion). Do not remove, merge, or silently rewrite this feature during unrelated storefront edits.

## Eligibility and benefits
- Qualification threshold: 400 copies.
- Classification: Class A — VIP.
- Experience: Day Use in العين السخنة during July.
- Teacher gift: the teacher chooses one valuable, exclusive VIP gift. Its value tier must be higher than the ordinary rewards program, including the existing vouchers and bullion. Do not invent a gift catalogue or cash value.
- Student gifts: the teacher chooses gifts for 400 students.
- Company benefit: exams provided by شركة سلاح التلميذ.
- Follow-up: collect an evaluation of the trip and gifts after the experience.

## Storefront placement
- Show the campaign immediately after the last preparatory-stage (إعدادي) book in the public catalog.
- When the preparatory stage filter is selected, show the campaign after the filtered preparatory books.
- Do not show it as a generic after-hero/after-catalog banner; keep it attached to the end of the preparatory-stage catalog section.
- Keep the campaign independent from ordinary voucher/bullion rewards and from product-review feedback.

## Source of truth
- Content/component: `class-a-vip.js`
- Placement logic: `renderProducts()` in `app.js`
- Styling: `.class-a-vip-card` in `styles.css`
- Script load order: `class-a-vip.js` must load before `app.js` in `index.html`.

## Change protection
Any future edit to the storefront must preserve this file, the dedicated component, its placement logic, and its script include unless the store owner explicitly approves a change to the Class A VIP campaign. Keep this contract updated alongside any approved campaign change.
