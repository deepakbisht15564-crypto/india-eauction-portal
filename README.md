# Hammer auction directory

Static-first auction directory with a small Python server for serving the UI and auction JSON.

## Run locally

```sh
python3 server.py
```

Open <http://127.0.0.1:4173>.

The static site can also be hosted on GitHub Pages. It falls back to `auctions.json` when the Python API is not available; the refresh button cannot fetch or publish live listings on static hosting.

## GitHub Pages deployment

The workflow in `.github/workflows/pages.yml` deploys the repository root whenever a commit is pushed to `main`. Enable GitHub Pages for the repository with **Build and deployment → GitHub Actions** if it is not enabled automatically. The deployed page is static and uses the demo JSON dataset.

## Demo dataset and notices

`auctions.json` contains 18 **fictional demo records** dated January and February 2027, covering sample bank auctions in Haryana, Delhi, Maharashtra, Uttar Pradesh and other states. Bank names, property details, amounts, dates and borrowers are illustrative only. They are not verified or published bank auction listings.

Each “Sample notice” opens a printable mock notice. The notice page and Excel export explicitly label the data as fictional. Never use these records for bidding, payment or property due diligence.

## Data refresh status

The Refresh button runs `collector.py`. At this stage the collector only checks whether the BAANKNET and IBAPI homepages respond; it does **not** scrape, verify or import auction listings. The example records remain demo data. Do not present this as a live or automatically updated auction feed.

For production, implement and validate a source-specific importer against sources' terms and available interfaces, retain the original official notice URL and publication date, and establish a reliable scheduled job and review process before marking any record as verified.

## Excel export

The Download Excel button exports the currently filtered rows as an Excel-compatible `.xls` file. The export includes a demo-only notice status and local sample-notice URL so the mock data cannot be mistaken for verified notices.
