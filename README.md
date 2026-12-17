# Shakti Spandana

A Node.js storefront for Reiki bookings and a small shop, with a password-protected admin area. Products, sessions, orders, bookings, and store settings are stored in SQLite under `data/`.

The storefront supports English and Kannada. Built-in product and session listings are translated with the language toggle; custom catalog text stays as entered.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set a strong `ADMIN_PASSWORD` and a random `SESSION_SECRET` in `.env`. Generate a secret with:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

5. Run `npm run dev`, then open `http://localhost:3000`. The admin page is at `http://localhost:3000/admin`.

The site seeds sample Reiki sessions, crystals, books, Reiki self-care products, and Kalpana's healer profile the first time it starts. Change or archive these from the admin page. Manage healer profiles and photos in the **Healers** tab.

Product, Reiki session, healer, and UPI QR images can be uploaded, replaced, or removed from their admin forms. Upload JPG, PNG, WebP, or AVIF files up to 5 MB; they are resized and stored as WebP files in `data/uploads/`, alongside the SQLite data.

Configure SMTP in `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and, if required by your provider, `SMTP_USER` and `SMTP_PASS`) to send booking confirmation emails. Booking checkout does not depend on SMTP; failed email sends are shown in the admin bookings list and can be retried there.

Regenerate the favicon and app icon variants, which use the logo with a transparent background, with `npm run generate:icons`.

## Payments

## Manual UPI payments

In **Admin → Settings**, enter the business UPI ID and optionally upload a UPI QR image and add payment instructions. Set the flat shipping fee there as well (use `0` for free shipping) to enable product checkout.

Customers pay with their UPI app and submit the UTR/transaction reference. Requests without a submitted reference expire after 15 minutes; requests awaiting verification keep the relevant healer slot and product stock reserved. In **Admin → Payments** or **Orders & bookings**, check the payment in your bank/UPI account before approving or rejecting it. Approval confirms the Reiki session and starts product shipping; rejection releases reserved stock and the slot. Never approve a reference based only on what the customer entered—the app does not verify bank payments automatically.

Reiki sessions are offered daily at 7:00 AM IST, up to 60 days ahead. A booking blocks that start time for its selected healer; other healers can still be selected for the same date and time.

## Delhivery

For staging, keep `DELHIVERY_BASE_URL=https://staging-express.delhivery.com`; use `https://track.delhivery.com` only when switching to a live Delhivery account. Configure the API token and pickup/seller details in `.env`:

- `DELHIVERY_API_TOKEN`
- `DELHIVERY_PICKUP_NAME`, `DELHIVERY_PICKUP_ADDRESS`, `DELHIVERY_PICKUP_CITY`, `DELHIVERY_PICKUP_STATE`, `DELHIVERY_PICKUP_PIN`, `DELHIVERY_PICKUP_PHONE`
- `DELHIVERY_SELLER_NAME`

Approved product orders are submitted to Delhivery. If provider setup is incomplete or shipment creation fails, the order remains recorded and the admin order view shows the shipping status; an admin can retry shipment creation there. Product weight is managed per listing in the admin page.

## Notes before launch

- Replace the sample descriptions/prices with approved business information; configure the UPI ID and shipping fee before enabling checkout.
- Keep `.env` private. Do not commit provider secrets. The SQLite database is local persistent storage; production hosting must provide persistent storage and HTTPS.
- The appointment calendar uses `APP_TIME_ZONE` (default `Asia/Kolkata`) and allows bookings up to 60 days ahead.
- Confirm each manual UPI payment against the account statement before approval.
- Reiki content is presented as complementary wellness information, not medical advice or treatment.
- The current product photographs are representative stock imagery. Replace them with photos of the actual items before taking live orders.

## Photography

The local, optimized WebP photos are from Pexels and are used under the Pexels license:

- [Reiki session](https://www.pexels.com/photo/a-woman-performing-healing-ritual-6998240/) and [treatment room](https://www.pexels.com/photo/crop-masseuse-performing-reiki-massage-5240734/)
- [Meditation](https://www.pexels.com/photo/woman-in-pink-crop-top-and-jogging-pants-practicing-yoga-7346634/) and [outdoor practice](https://www.pexels.com/photo/close-up-shot-of-a-person-sitting-on-a-yoga-mat-while-meditating-8534279/)
- [Crystal selection](https://www.pexels.com/photo/assorted-various-crystals-and-polished-semiprecious-stones-against-gray-background-4040598/), [quartz](https://www.pexels.com/photo/crystals-on-white-surface-6614225/), and [crystal cluster](https://www.pexels.com/photo/crystals-on-wooden-table-3610753/)
- [Books](https://www.pexels.com/photo/books-on-brown-wooden-table-3981761/) and [journal](https://www.pexels.com/photo/book-and-pen-on-notebook-895465/)
