# BidEstate

BidEstate is an English-language directory for upcoming Indian bank and NBFC property auctions. It provides source-linked listings, account-based search limits, property detail downloads, monthly subscriptions, and an owner-only full export.

## What users can do

- Create an account and run two free searches.
- Subscribe for ₹1,500 per month to continue searching and unlock up to 200 unique properties during each active subscription period.
- Revisit and download details for an unlocked property without consuming another unlock during that billing period.
- Review the source and available sale notice for each listing.
- The authorized owner can search, view, and export the complete active directory without subscriber limits.

The site does not place bids or guarantee auction data. Public listings and original notices can change; users must verify every detail with the issuing institution.

## Architecture and access control

- The public website is a static GitHub Pages app. Auction details are not packaged into the Pages artifact.
- Supabase Auth manages user accounts; Supabase Postgres and Edge Functions enforce search, subscription, and property-unlock limits server-side.
- Razorpay handles recurring INR subscriptions. The backend verifies checkout signatures and Razorpay webhooks; the subscription price is never accepted from the browser.
- The daily GitHub Actions collector reads the existing private listing set, scans permitted public sources, and syncs results to Supabase.
- `supabase-config.js` contains only the public Supabase URL, public anon key, and Razorpay checkout key ID. Never put a Supabase service-role key or Razorpay secret in a public file.

## Initial setup required

The repository does not include credentials for a Supabase project or Razorpay account. Membership, payment, search, and owner exports stay disabled until these steps are completed.

1. Create a Supabase project. Apply all SQL migrations in `supabase/migrations/` in filename order (or with the Supabase CLI).
2. Set the Supabase Auth site URL to the deployed GitHub Pages URL and configure email confirmation/SMTP for production.
3. Create a Razorpay monthly subscription plan for exactly ₹1,500 (INR, monthly, interval 1). Copy its plan ID.
4. Deploy the Edge Functions in `supabase/functions/`. Set these server-side Supabase secrets:

   ```text
   SUPABASE_SERVICE_ROLE_KEY
   RAZORPAY_KEY_ID
   RAZORPAY_KEY_SECRET
   RAZORPAY_PLAN_ID
   RAZORPAY_WEBHOOK_SECRET
   AUCTION_INGEST_SECRET
   ```

   Supabase provides `SUPABASE_URL` and `SUPABASE_ANON_KEY` to Edge Functions. `billing-webhook`, `collector-data`, and `ingest-auctions` have JWT verification disabled in `supabase/config.toml`; their own signature/shared-secret checks are mandatory.
5. In Razorpay, configure the webhook URL as `https://<project-ref>.supabase.co/functions/v1/billing-webhook` with the same webhook secret. Subscribe to subscription activation, charge, cancellation, pause/resume, completion, and halt events.
6. In GitHub repository **Settings → Secrets and variables → Actions**, add:

   ```text
   SUPABASE_URL
   AUCTION_INGEST_SECRET
   ```

   `AUCTION_INGEST_SECRET` must match the Supabase Edge Function secret.
7. Set the public Supabase URL, public anon key, and Razorpay key ID in `supabase-config.js`, then deploy the website.
8. Create and confirm your owner account through `login.html`. In the Supabase SQL editor, promote only your verified account:

   ```sql
   update public.profiles
   set role = 'owner'
   where lower(email) = lower('YOUR_VERIFIED_OWNER_EMAIL');
   ```

   The owner export is protected by the Edge Function role check; hiding the dashboard link alone is not used as authorization.

Use Razorpay test keys and a test plan before enabling live payments. A live subscription requires a correctly configured Razorpay plan and webhook.

## Daily listing collection

`.github/workflows/pages.yml` runs daily at 06:00 IST and on manual dispatch. The collector checks source robots rules, scans configured public sources, reads supported HTML/PDF notices, and sends verified results to Supabase. If no upcoming notice can be verified, it sends an explicitly marked empty result instead of inventing sample listings; Supabase then deactivates stale records. It does not publish the collected dataset in the Pages artifact or commit it to the repository. If the Supabase Actions secrets are missing, the workflow reports a warning and cannot persist listings.

Authenticity rules are strict: sale notices must resolve to an allowlisted bank or official auction-portal domain. Aggregators are discovery-only; their own PDFs/images are rejected. An aggregator-discovered record is admitted only after the issuing bank is identified in a readable official notice and the listing details are rebuilt from that notice. Photos are shown only when found within a row on an official bank/portal page; otherwise the UI explicitly says that no official property photo was provided and does not substitute stock imagery.

Coverage is partial: some bank portals block automated access, require JavaScript, or publish scanned notices. Those listings are excluded when the official notice cannot be verified from readable text. This intentionally prefers fewer verified listings over unverified coverage. Automatically extracted information may still be incomplete; users must check every official notice and confirm the auction is active.

The repository previously contained public sample/live listing JSON in its Git history. Removing that file from the current branch does not erase existing public Git history or make original public notices private. The subscription controls access through BidEstate's current API; it cannot prevent people from accessing auction notices on their original public sources.

## Local development

```sh
python3 -m pip install -r requirements.txt
python3 server.py
```

Open <http://127.0.0.1:4173>. The public search and membership flows require configured Supabase and Razorpay services.

Run collector tests with:

```sh
python3 -m unittest discover -s tests -v
```
