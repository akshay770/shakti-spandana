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

Product, Reiki session, and healer images can be uploaded, replaced, or removed from their admin forms. Upload JPG, PNG, WebP, or AVIF files up to 5 MB; they are resized and stored as WebP files in `data/uploads/`, alongside the SQLite data.

Configure SMTP in `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and, if required by your provider, `SMTP_USER` and `SMTP_PASS`) to send booking confirmation emails. Booking checkout does not depend on SMTP; failed email sends are shown in the admin bookings list and can be retried there.

Regenerate the favicon and app icon variants, which use the logo with a transparent background, with `npm run generate:icons`.

## Payments

Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `.env` (use `rzp_test_` keys until you are ready for real payments). The keys are read only from the environment; Admin shows whether they are set and in which mode. The server creates each Razorpay order with an amount it works out itself, checks the payment signature, and confirms the payment with Razorpay before a booking or order is confirmed. If a customer pays but closes the page early, the server finds the payment by checking Razorpay every few minutes. A `payment.captured` webhook to `/api/payments/webhook` is optional (`RAZORPAY_WEBHOOK_SECRET`).

The keys are checked with Razorpay when the site starts. While they are not set, or Razorpay rejects them, Book and Buy still open the booking form and bag, but the form says online payment is being set up; nothing is booked without a verified payment. Admin → Settings shows which state the keys are in.

On the live server the keys go in `/opt/shakti-spandana/app.env`. After changing that file, restart the site with `cd /opt/shakti-spandana && docker compose up -d --force-recreate`.

Shipping is a fixed ₹99 per product order (`flatShippingPaise` in `server.js`).

A session can offer a package as an add-on (**Admin → Reiki sessions → Add-on package**). The package starts the day after the session, with the same healer, at a package time the customer chooses, and is paid together with the session.

To try the landing page's checkout with real money, **Admin → Settings** makes a link that charges ₹1, for 30 minutes or one paid purchase. The order is marked as a test.

## WhatsApp and Meta Pixel

Set `WHATSAPP_NUMBER` (digits with country code, for example `919876543210`) to show the floating WhatsApp button, which opens a chat with the message "REIKI". Set `META_PIXEL_ID` to load the Meta Pixel on every page. It sends PageView, Contact (a WhatsApp tap), InitiateCheckout (the payment window opens) and Purchase (only after the server has verified the payment, with the amount in INR).

Level 1 purchases from the landing page are also reported to Meta from the server (`lib/meta.js`), once an access token from Events Manager is saved in **Admin → Settings**. Both reports carry the order ID as event ID, so Meta counts one sale. The server sends the amount, the visitor's IP address and browser, and Meta's `_fbp` and `_fbc` cookies, but no name, email or phone number. Failed reports never affect the order and are tried again for up to 6 days.

## Reiki Level 1 landing page

The page for ads is in `landing/` and is served only at `LANDING_HOST` (default `app.reikishakthi.com`). The main site's pages do not change. It runs in the same server, so it shares Razorpay, the healers and the Meta Pixel. To put it online, point the `app` DNS record at this server and add the address to the reverse proxy with HTTPS, passing the `Host` header through.

It sells the active session with "Level 1" in its name, for ₹1,999 (`levelOneOfferPaise` in `server.js`), with the price set in Admin struck through when it is higher. That offer lasts five minutes each time the page is opened (`levelOneOfferMs`), shown by a countdown; then the page and checkout charge the price set in Admin until the page is opened again. The page sends the signed opening time with the purchase, so the price charged is the one shown. Everyone sees rupees. Set `LANDING_DOLLARS=true` to let visitors outside India see and pay $19, and $4 for the guide book (`levelOneDollarCents` and `guideBookDollarCents`). The server decides this from the visitor's address (`lib/country.js`), so the reverse proxy must send `X-Forwarded-For`; an unknown address gets rupees. Dollar payments need international payments turned on in Razorpay. Run `npm update @ip-location-db/geo-whois-asn-country-mmdb` now and then to refresh the country list. The main site keeps the Admin price, in rupees. Facebook and Instagram open ads in their own browser, where Razorpay's pop-up does not appear, so there the page goes to Razorpay and comes back through `/api/payments/return`. Meta Events Manager counts `LevelOneFormSeen`, `LevelOneFormStarted` and `LevelOnePaymentNotCompleted`, with only the ad's name. Healers are shown for information only. Buy now goes to payment, and the team contacts the customer afterwards to agree the session time. Purchases appear in **Admin → Orders** with the ad's name. Link each ad to `https://app.reikishakthi.com/?ad=name`; the names and headlines are in `ADS` in `landing/landing.js`.

The ₹299 guide book checkbox appears once the PDF is saved in **Admin → Settings**, which stores it at `data/guide-book.pdf` (or `GUIDE_BOOK_FILE`). Never commit the PDF: this repository is public. Buyers get a private download link after payment and in the confirmation email, which uses `SITE_URL`.

## Policy pages

`/privacy`, `/terms`, `/refund`, `/shipping`, `/contact` and `/disclaimer` are in `public/pages/`, in English and Kannada, linked from the footer.

## Delhivery

Connect Delhivery in **Admin > Settings > Delivery**. It needs only the API token (Delhivery One > Settings > API Setup) and the pickup location name, which must match Delhivery One exactly. The token is checked before saving, and live or test is detected from it. The `DELHIVERY_*` values in `.env` are used only while nothing is saved there.

Once connected, a customer's PIN code is checked before payment (checkout continues if Delhivery cannot be reached). Paid orders are sent automatically. If a shipment fails, the order stays paid and shows Delhivery's reason, and the admin can retry. Labels and pickup requests are handled in Delhivery One.

## Notes before launch

- Replace the sample descriptions/prices with approved business information; configure online payment before launch.
- Keep `.env` private. Do not commit provider secrets. The SQLite database is local persistent storage; production hosting must provide persistent storage and HTTPS.
- The appointment calendar uses `APP_TIME_ZONE` (default `Asia/Kolkata`) and allows bookings up to 60 days ahead.
- Confirm the money is in your account before choosing **Payment received**.
- Reiki content is presented as complementary wellness information, not medical advice or treatment.
- The current product photographs are representative stock imagery. Replace them with photos of the actual items before taking live orders.

## Photography

The local, optimized WebP photos are from Pexels and are used under the Pexels license:

- [Reiki session](https://www.pexels.com/photo/a-woman-performing-healing-ritual-6998240/) and [treatment room](https://www.pexels.com/photo/crop-masseuse-performing-reiki-massage-5240734/)
- [Meditation](https://www.pexels.com/photo/woman-in-pink-crop-top-and-jogging-pants-practicing-yoga-7346634/) and [outdoor practice](https://www.pexels.com/photo/close-up-shot-of-a-person-sitting-on-a-yoga-mat-while-meditating-8534279/)
- [Crystal selection](https://www.pexels.com/photo/assorted-various-crystals-and-polished-semiprecious-stones-against-gray-background-4040598/), [quartz](https://www.pexels.com/photo/crystals-on-white-surface-6614225/), and [crystal cluster](https://www.pexels.com/photo/crystals-on-wooden-table-3610753/)
- [Books](https://www.pexels.com/photo/books-on-brown-wooden-table-3981761/) and [journal](https://www.pexels.com/photo/book-and-pen-on-notebook-895465/)
