# School Fee Server (Bakong auto-check)

Parents open your site, type the student's name, any amount and the number of months, get a KHQR for exactly that amount, and the screen turns green when Bakong confirms payment. The student is marked paid in `/admin` with the date, even if the parent closed the page. Languages: English, Khmer, Chinese.

## 1. Get a Bakong token
1. Register at https://api-bakong.nbc.gov.kh/register (school name, email). Confirm the email.
2. NBC emails the token (usually within 24 hours). It expires after 90 days: renew on the same site and replace it in `.env`.
3. Know your Bakong account ID (like `name@acleda` or `name@kbprasac`). The money goes there.

### ACLEDA example (read from the school's own QR)
Your KHQR text contains: Bakong ID `khqr@aclb`, account info `85529993174`, bank `ACLEDA`, name `CHEA HIGECH`, currency KHR. Put these in `.env`:
```
BAKONG_ACCOUNT=khqr@aclb
BAKONG_ACCOUNT_INFO=85529993174
ACQUIRING_BANK=ACLEDA
MERCHANT_NAME=CHEA HIGECH
CURRENCY=KHR
```
Your QR is in riel (KHR). If parents pay in dollars, you need a USD KHQR from ACLEDA, with its own values.

## 2. Install (needs Node.js 20.6 or newer, on a server in Cambodia)
```
npm install
cp .env.example .env     # then edit .env
npm start
```
Open `http://YOUR-SERVER:3000/` (parents) and `/admin` (you; user name anything, password = ADMIN_PASSWORD).

Keep it running with `pm2 start "npm start" --name school-fee` (install pm2 with `npm i -g pm2`).
Put it behind HTTPS (for example Caddy or nginx), otherwise the admin password is sent in plain text.

## 3. Test before telling parents
1. In `/admin`, add a test student with a small fee (for example 100 riel with CURRENCY=KHR).
2. On the parents' page, find the student, make a QR, pay it with a real bank app.
3. The screen should turn green within about POLL_SECONDS seconds, and the grid in `/admin` should show the date.
4. First try NBC's test server by setting `BAKONG_BASE=https://sit-api-bakong.nbc.gov.kh` if you have a test token.

## Things to know
- Free token limit: one tutorial says about 100 checks per day (not confirmed by NBC). The server checks each unpaid QR every POLL_SECONDS and stops at DAILY_CHECK_LIMIT. If you have more, raise the limits in `.env`. The admin page shows today's use.
- Only fixed-amount QRs can be checked. Parents cannot change the amount.
- A QR expires after QR_MINUTES. The server checks once more after expiry.
- Any amount is allowed, so extra-class fees can change every month. The admin grid shows the amount paid per month, and a month paid for less than the monthly fee is shown in orange.
- Cash payments: add them in `/admin` with the date, months and amount. The same month cannot be paid twice.
- Parents can find students by typing at least 3 letters of the name. They see only name, class, fee and the next due date.
- Data is in `data/data.json`. Back it up regularly.
- Tested with a simulated Bakong reply, not the real Bakong.
