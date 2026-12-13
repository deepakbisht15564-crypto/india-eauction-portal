# India E-Auction Portal

Static-first auction directory with a small Python server for serving the UI and auction JSON.

## Run locally

```sh
python3 -m pip install -r requirements.txt
python3 server.py
```

Open <http://127.0.0.1:4173>.

The static site can also be hosted on GitHub Pages. It falls back to `auctions.json` when the Python API is not available.

## GitHub Pages deployment

The workflow in `.github/workflows/pages.yml` collects notices and deploys the repository root whenever a commit is pushed to `main`, when manually triggered, and daily at 06:00 India Standard Time. The deployed page is static and reads its current dataset from `auctions.json`.

## Demo dataset and notices

`auctions.json` contains 18 **fictional demo records** dated January and February 2027, covering sample bank auctions in Haryana, Delhi, Maharashtra, Uttar Pradesh and other states. Bank names, property details, amounts, dates and borrowers are illustrative only. They are not verified or published bank auction listings.

Each “Sample notice” opens a printable mock notice. The notice page and Excel export explicitly label the data as fictional. Never use these records for bidding, payment or property due diligence.

## Automatic collection and limits

`auction_sources.json` lists free public bank auction portals, bank homepages, and a public aggregator. `collector.py` checks each site's `robots.txt`, follows same-site auction pages and sitemaps at a low request rate, reads structured HTML tables, and extracts text from readable PDF notices. Aggregator listings are accepted only when a sale-notice link is found, and remain marked as aggregator-sourced. It imports only future listings with a notice link; it does not invent missing fields. `pypdf` is used for text-based PDF notices.

Many bank portals are dynamic, require JavaScript/login, or publish scanned PDFs. Those sources may not yield listings until a source-specific adapter is added. Every automatically parsed listing must still be checked against its original notice; the collector cannot verify title, possession, withdrawal, or whether the auction is still active. If no listing is parsed, the site keeps clearly labelled fictional demo records rather than implying the demo data is real.

The GitHub Actions workflow runs the collector before deploying and commits dataset changes back to `main`. The local Refresh button runs the same collector through `server.py`.

## Excel export

The Download Excel button exports the currently filtered rows as an Excel-compatible `.xls` file, including the source page, original notice URL, and an explicit demo or auto-parsed status.
