# Storefront Survey and Poster Placement Contract

## Product-development survey
- At the very bottom of the public storefront, after the catalog and gift section.
- Heading: "شارك في تطوير منتجات سلاح التلميذ".
- Rating scale 1–5; 1–3 are private complaints, 4–5 are positive.
- The public counter starts at 4 and increments only for ratings 4 or 5. Positive comments and teacher details are never shown publicly.
- The form contains "اكتب ملاحظتك", then phone on the left and teacher name on the right, followed by "إرسال".
- Complaints are stored separately from ordinary product reviews, visible only to verified administrators, and queued for the existing admin web-push worker. Toti announces newly detected complaints in the authenticated admin dashboard.

## Empty poster slots
- Four image-free anchors: `primary-english-before`, `primary-before`, `preparatory-before`, `preparatory-after`.
- They intentionally contain no artwork; Toti/admin poster management can populate them later.
- Keep these placement anchors stable.

## Class A VIP
- Class A VIP is displayed after the last preparatory-stage book.
