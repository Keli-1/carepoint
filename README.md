# CarePoint — Hospital management system

![Screenshot](docs/screenshot.webp)

Patients book doctors by time slot; doctors run consultations and write prescriptions; billing is paid at the cashier or online.

**Live demo:** https://keli-carepoint.onrender.com *(free hosting: the first visit after a quiet spell can take up to a minute to wake up, and demo data resets then)*

## Features
- Departments and doctors with working days; double-booking prevented
- Doctor consultation notes, diagnosis, prescriptions, printable records
- Automatic invoices; Paystack payment for patients; admin records cash/insurance
- Admin dashboard: staff management, check-in, revenue and workload stats

## Demo accounts
Password for all: `password` (there are one-click buttons on the login page)

| Role | Email |
|------|-------|
| Patient | patient@carepoint.test |
| Doctor | doctor@carepoint.test |
| Admin | admin@carepoint.test |

## Tech
- **Back end:** Node.js 22 with zero npm dependencies: a custom HTTP router, built-in `node:sqlite` database, scrypt password hashing, HMAC-signed tokens, role and ownership checks on every route
- **Front end:** vanilla JavaScript single-page app with hash routing and escaped HTML templates
- **Payments:** Paystack, initialised and verified server-side, with webhook signature checks and amount verification

## Run locally
```bash
node server.js          # http://localhost:3003
```
Requires Node.js 22.5+. The database (`data/app.db`) is created and filled with demo data on first start.

### Paystack
Copy `.env.example` to `.env` and add your `PAYSTACK_SECRET_KEY` / `PAYSTACK_PUBLIC_KEY` (test keys start with `sk_test_` / `pk_test_`). Never commit `.env`.

## Credits
Original code by [Ernest Kekeli Wemegah](https://keli-1.github.io), inspired by the features of hospital-management projects. Photos from [Unsplash](https://unsplash.com).
