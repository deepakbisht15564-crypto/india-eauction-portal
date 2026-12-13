import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.robotparser
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen

try:
    from pypdf import PdfReader
except ImportError:
    PdfReader = None

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "auctions.json"
SOURCES_FILE = ROOT / "auction_sources.json"
USER_AGENT = "IndiaAuctionNoticeIndexer/1.0 (public notice links; low-frequency daily fetch)"
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
FETCH_TIMEOUT_SECONDS = 10
MAX_PAGES_PER_SOURCE = 5
MAX_NOTICES_PER_SOURCE = 12
OFFICIAL_NOTICE_DOMAINS = (
    "baanknet.com", "ibapi.in", "sbi.bank.in", "sbi.co.in", "pnb.bank.in",
    "bankofbaroda.bank.in", "bankofbaroda.in", "hdfcbank.com",
    "mstcecommerce.com",
)
AGGREGATOR_DOMAINS = ("bankauctions.in",)
AUCTION_WORDS = ("auction", "e-auction", "eauction", "sale-notice", "sale_notice")
STATE_NAMES = (
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
    "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
    "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
    "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
    "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
    "Delhi", "Jammu and Kashmir", "Ladakh",
)
CITY_STATES = {
    "ahmedabad": "Gujarat", "bengaluru": "Karnataka", "bhubaneswar": "Odisha",
    "chennai": "Tamil Nadu", "coimbatore": "Tamil Nadu", "delhi": "Delhi",
    "faridabad": "Haryana", "gurugram": "Haryana", "gurgaon": "Haryana",
    "hyderabad": "Telangana", "jaipur": "Rajasthan", "kochi": "Kerala",
    "kolkata": "West Bengal", "lucknow": "Uttar Pradesh", "madurai": "Tamil Nadu",
    "mumbai": "Maharashtra", "mysuru": "Karnataka", "noida": "Uttar Pradesh",
    "panchkula": "Haryana", "pune": "Maharashtra", "surat": "Gujarat",
    "thiruvananthapuram": "Kerala", "thrissur": "Kerala", "trichy": "Tamil Nadu",
    "tiruchirappalli": "Tamil Nadu",
}


class ListingPageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.tables = []
        self.links = []
        self.images = []
        self.page_text = []
        self.row = None
        self.table = None
        self.cell = None
        self.anchor = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "table":
            self.table = []
        elif tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = {"text": [], "links": [], "images": []}
            self.row.append(self.cell)
        elif tag == "a" and attrs.get("href"):
            href = urllib.parse.urljoin(self.get_starttag_text() or "", attrs["href"])
            self.anchor = {"href": attrs["href"], "text": []}
            if self.cell is not None:
                self.cell["links"].append(self.anchor)
            self.links.append(self.anchor)
        elif tag == "img":
            image_src = attrs.get("data-src") or attrs.get("data-original") or attrs.get("src")
            if not image_src and attrs.get("srcset"):
                image_src = attrs["srcset"].split(",", 1)[0].strip().split()[0]
            image = {
                "src": image_src or "",
                "alt": attrs.get("alt", ""),
            }
            if image["src"]:
                self.images.append(image)
                if self.cell is not None:
                    self.cell["images"].append(image)
        elif tag == "br" and self.cell is not None:
            self.cell["text"].append(" ")

    def handle_endtag(self, tag):
        if tag == "a":
            self.anchor = None
        elif tag in ("td", "th"):
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if self.row:
                self.rows.append(self.row)
                if self.table is not None:
                    self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.table is not None:
            if self.table:
                self.tables.append(self.table)
            self.table = None

    def handle_data(self, data):
        text = " ".join(data.split())
        if text:
            self.page_text.append(text)
            if self.cell is not None:
                self.cell["text"].append(text)
            if self.anchor is not None:
                self.anchor["text"].append(text)


def cell_text(cell):
    return " ".join(cell["text"]).strip()


def normalized(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def column_index(headers, terms):
    for index, value in enumerate(headers):
        key = normalized(value)
        if any(term in key for term in terms):
            return index
    return None


def parse_date(value):
    value = " ".join(value.replace(",", " ").split())
    patterns = (
        "%d/%m/%Y %I:%M %p", "%d-%m-%Y %I:%M %p", "%d.%m.%Y %I:%M %p",
        "%d/%m/%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S", "%d.%m.%Y %H:%M:%S",
        "%d/%m/%Y %H:%M", "%d-%m-%Y %H:%M", "%d.%m.%Y %H:%M",
        "%Y/%m/%d %H:%M", "%Y-%m-%d %H:%M",
        "%d %b %Y %I:%M %p", "%d %B %Y %I:%M %p",
        "%d %b %Y %H:%M", "%d %B %Y %H:%M",
        "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y",
        "%d %b %Y", "%d %B %Y", "%Y-%m-%d", "%Y/%m/%d",
    )
    for pattern in patterns:
        try:
            parsed = datetime.strptime(value, pattern)
            return parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


DATE_RE = re.compile(
    r"\b(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|"
    r"Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|"
    r"Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}|\d{4}-\d{2}-\d{2})"
    r"(?:\s+\d{1,2}:\d{2}\s*(?:AM|PM)?)?",
    re.IGNORECASE,
)
AUCTION_DATE_LABELS = (
    "date and time of e-auction", "date & time of e-auction",
    "date and time of auction", "date & time of auction",
    "date of e-auction", "auction date", "date of auction",
    "e-auction date", "scheduled auction date",
)
PROPERTY_LABELS = (
    "description of immovable property", "description of the immovable property",
    "description of property", "description of the property",
    "description of mortgaged property", "description of secured property",
    "property description", "property details", "details of secured asset",
)


def labeled_value(text, labels):
    lines = [line.strip(" :-\t") for line in text.splitlines() if line.strip()]
    for index, line in enumerate(lines):
        for label in labels:
            match = re.search(rf"\b{label}\b\s*(?:[:\-]\s*)?(.*)", line, re.IGNORECASE)
            if match:
                value = match.group(1).strip(" :-\t")
                if value:
                    return value
                if index + 1 < len(lines):
                    return lines[index + 1]
    return ""


def money_value(text, labels):
    for line in text.splitlines():
        if any(re.search(rf"\b{label}\b", line, re.IGNORECASE) for label in labels):
            match = re.search(
                r"(?:₹|INR|Rs\.?|Rupees?)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crore|cr|lakh|lac)?",
                line,
                re.IGNORECASE,
            )
            if match:
                amount = match.group(1).strip()
                unit = match.group(2)
                return f"{amount} {unit}" if unit else amount
    return ""


def infer_state(text):
    lowered = text.lower()
    state = next((state for state in STATE_NAMES if state.lower() in lowered), "")
    if state:
        return state
    for city, city_state in CITY_STATES.items():
        if re.search(rf"\b{re.escape(city)}\b", lowered):
            return city_state
    return "Not specified"


def format_auction_date(parsed, original):
    if re.search(r"\d{1,2}:\d{2}", original):
        return parsed.strftime("%d %b %Y, %I:%M %p")
    return parsed.strftime("%d %b %Y")


def parse_notice_text(text, source, notice_url):
    date_line = labeled_value(text, AUCTION_DATE_LABELS)
    date_match = DATE_RE.search(date_line)
    auction_date = parse_date(date_match.group(0)) if date_match else None
    if not auction_date or auction_date.date() < datetime.now(timezone.utc).date():
        return None

    property_description = labeled_value(text, PROPERTY_LABELS)
    if not property_description:
        return None

    reserve = money_value(text, ("reserve price", "reserve amount", "upset price"))
    emd = money_value(text, ("earnest money deposit", "emd amount", "emd"))
    location = labeled_value(text, ("property address", "situated at", "location", "address"))
    area = labeled_value(text, ("area", "built up area", "plot area", "land area"))
    possession = labeled_value(text, ("possession status", "nature of possession", "possession"))
    digest = hashlib.sha256(f"{notice_url}|{auction_date.isoformat()}".encode()).hexdigest()[:12].upper()
    bank = source["bank"]
    return {
        "id": f"LIVE-{digest}",
        "property": property_description[:180],
        "location": location[:160] or "See official notice",
        "state": infer_state(f"{location} {property_description}"),
        "bank": bank,
        "assetType": "Property",
        "area": area[:80] or "See official notice",
        "reservePrice": f"₹{reserve}" if reserve else "See official notice",
        "emd": f"₹{emd}" if emd else "See official notice",
        "auctionDate": format_auction_date(auction_date, date_line),
        "auctionDateIso": auction_date.date().isoformat(),
        "inspectionDate": "See official notice",
        "possessionType": possession[:80] or "See official notice",
        "noticeUrl": notice_url,
        "noticeSourceType": notice_source_type(notice_url),
        "verificationLevel": "official-notice-text",
        "sourceUrl": source["url"],
        "sourceName": source["name"],
        "lastVerifiedAt": datetime.now(timezone.utc).isoformat(),
        "isDemo": False,
    }


def notice_diagnostics(text):
    auction_label = re.compile(r"(?:date|schedule).{0,35}auction|auction.{0,35}date", re.IGNORECASE)
    property_label = re.compile(r"(?:description|details).{0,35}(?:property|asset)|(?:property|asset).{0,35}description", re.IGNORECASE)
    date_line = labeled_value(text, AUCTION_DATE_LABELS)
    date_match = DATE_RE.search(date_line)
    property_description = labeled_value(text, PROPERTY_LABELS)
    return {
        "hasAuctionDateLabel": bool(auction_label.search(text)),
        "auctionDateParsed": bool(date_match and parse_date(date_match.group(0))),
        "hasPropertyLabel": bool(property_label.search(text)),
        "propertyValueFound": bool(property_description),
        "hasReserveLabel": bool(re.search(r"reserve price|reserve amount|upset price", text, re.IGNORECASE)),
        "dateExamples": DATE_RE.findall(text)[:4],
    }


def extract_pdf_text(content):
    if PdfReader is None or not content.startswith(b"%PDF"):
        return ""
    try:
        from io import BytesIO
        reader = PdfReader(BytesIO(content), strict=False)
        return "\n".join(page.extract_text() or "" for page in reader.pages[:20])
    except Exception as error:
        print(f"PDF text extraction failed: {error}")
        return ""


def extract_notice_text(content, content_type):
    pdf_text = extract_pdf_text(content)
    if pdf_text:
        return pdf_text
    if "html" not in content_type.lower() and not content.lstrip().startswith(b"<!doctype html"):
        return ""
    parser = ListingPageParser()
    parser.feed(content.decode("utf-8", errors="replace"))
    return "\n".join(parser.page_text)


def source_host(source):
    return (urllib.parse.urlparse(source["url"]).hostname or "").lower()


def is_source_url(url, source):
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    root_host = source_host(source)
    apex = root_host[4:] if root_host.startswith("www.") else root_host
    return parsed.scheme == "https" and (
        host in (root_host, apex)
        or host.endswith("." + root_host)
        or host.endswith("." + apex)
    )


def is_allowed_notice_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host == domain or host.endswith("." + domain) for domain in OFFICIAL_NOTICE_DOMAINS)


def notice_source_type(url):
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if is_allowed_notice_url(url):
        return "official"
    if any(host == domain or host.endswith("." + domain) for domain in AGGREGATOR_DOMAINS):
        return "aggregator"
    return "unverified"


def bank_name_matches(bank, notice_text):
    bank_name = normalized(bank)
    text = normalized(notice_text)
    if bank_name and bank_name in text:
        return True
    for suffix in ("limited", "ltd", "private", "pvt"):
        if bank_name.endswith(suffix):
            bank_name = bank_name[:-len(suffix)]
    return bool(bank_name and bank_name in text)


def enrich_listing_from_notice(text, listing):
    property_description = labeled_value(text, PROPERTY_LABELS)
    if property_description:
        listing["property"] = property_description[:180]
    reserve = money_value(text, ("reserve price", "reserve amount", "upset price"))
    if reserve:
        listing["reservePrice"] = f"₹{reserve}"
    emd = money_value(text, ("earnest money deposit", "emd amount", "emd"))
    if emd:
        listing["emd"] = f"₹{emd}"
    location = labeled_value(text, ("property address", "situated at", "location", "address"))
    if location:
        listing["location"] = location[:160]
    state = infer_state(f"{location} {property_description}")
    if state != "Not specified":
        listing["state"] = state
    area = labeled_value(text, ("area", "built up area", "plot area", "land area"))
    if area:
        listing["area"] = area[:80]
    possession = labeled_value(text, ("possession status", "nature of possession", "possession"))
    if possession:
        listing["possessionType"] = possession[:80]
    auction_line = labeled_value(text, AUCTION_DATE_LABELS)
    auction_match = DATE_RE.search(auction_line)
    auction_date = parse_date(auction_match.group(0)) if auction_match else None
    if auction_date and auction_date.date() >= datetime.now(timezone.utc).date():
        listing["auctionDate"] = format_auction_date(auction_date, auction_line)
        listing["auctionDateIso"] = auction_date.date().isoformat()
    inspection_line = labeled_value(text, ("date and time of inspection", "inspection date", "date of inspection"))
    inspection_match = DATE_RE.search(inspection_line)
    inspection_date = parse_date(inspection_match.group(0)) if inspection_match else None
    if inspection_date:
        listing["inspectionDate"] = format_auction_date(inspection_date, inspection_line)
    return listing


def robots_for_url(url, robots_cache):
    parsed = urllib.parse.urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    return robots_for({"url": origin + "/"}, robots_cache)


def verify_listing_notice(listing, source, robots_cache, status):
    notice_url = listing.get("noticeUrl", "")
    if not is_allowed_notice_url(notice_url) or status["noticeFilesChecked"] >= MAX_NOTICES_PER_SOURCE:
        return None
    try:
        notice_robots = robots_for_url(notice_url, robots_cache)
        if not notice_robots.can_fetch(USER_AGENT, notice_url):
            return None
        time.sleep(0.35)
        notice_final_url, notice_content_type, notice_content = fetch_url(notice_url)
    except (urllib.error.URLError, OSError, ValueError):
        status["noticeReadFailures"] += 1
        return None
    if not is_allowed_notice_url(notice_final_url):
        return None

    status["noticeFilesChecked"] += 1
    notice_text = extract_notice_text(notice_content, notice_content_type)
    if not notice_text:
        return listing if is_allowed_notice_url(source["url"]) else None
    status["noticePdfsWithText"] += 1
    if len(status["noticeParseDiagnostics"]) < 4:
        status["noticeParseDiagnostics"].append(notice_diagnostics(notice_text))

    official_listing = parse_notice_text(notice_text, source, notice_final_url)
    if not official_listing:
        if not is_allowed_notice_url(source["url"]):
            return None
        return enrich_listing_from_notice(notice_text, listing)

    if not is_allowed_notice_url(source["url"]):
        bank = listing.get("bank", "").strip()
        if not bank or normalized(bank) in ("seeofficialnotice", "participatingbank"):
            return None
        if not bank_name_matches(bank, notice_text):
            return None

        official_listing["bank"] = bank
        discovery_name = source["name"]
        discovery_url = source["url"]
        official_listing["discoverySourceName"] = discovery_name
        official_listing["discoverySourceUrl"] = discovery_url
        official_listing["sourceName"] = urllib.parse.urlparse(notice_final_url).hostname or "Official sale notice"
        official_listing["sourceUrl"] = notice_final_url
        official_listing["id"] = "LIVE-" + hashlib.sha256(
            f"{notice_final_url}|{official_listing['auctionDateIso']}".encode()
        ).hexdigest()[:12].upper()
        official_listing["verificationLevel"] = "official-notice-text"
        return official_listing

    listing = enrich_listing_from_notice(notice_text, listing)
    listing["noticeUrl"] = notice_final_url
    listing["noticeSourceType"] = "official"
    listing["verificationLevel"] = "official-notice-text"
    return listing


def fetch_url(url):
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,application/xml,*/*"})
    with urlopen(request, timeout=FETCH_TIMEOUT_SECONDS) as response:
        final_url = response.geturl()
        content = response.read(MAX_RESPONSE_BYTES + 1)
        if len(content) > MAX_RESPONSE_BYTES:
            raise ValueError("Response exceeded size limit")
        return final_url, response.headers.get("Content-Type", ""), content


def robots_for(source, cache):
    root = urllib.parse.urlparse(source["url"])
    origin = f"{root.scheme}://{root.netloc}"
    if origin in cache:
        return cache[origin]
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(f"{origin}/robots.txt")
    try:
        _, _, content = fetch_url(parser.url)
        parser.parse(content.decode("utf-8", errors="replace").splitlines())
    except urllib.error.HTTPError as error:
        if error.code == 404:
            parser.parse([])
        else:
            raise
    cache[origin] = parser
    return parser


def sitemap_pages(source, robots):
    urls = []
    sitemap_urls = robots.site_maps() or [urllib.parse.urljoin(source["url"], "/sitemap.xml")]
    for sitemap_url in sitemap_urls[:4]:
        if not is_source_url(sitemap_url, source) or not robots.can_fetch(USER_AGENT, sitemap_url):
            continue
        try:
            _, _, content = fetch_url(sitemap_url)
            root = ET.fromstring(content)
        except (urllib.error.URLError, OSError, ET.ParseError, ValueError):
            continue
        for node in root.iter():
            if node.tag.rsplit("}", 1)[-1] == "loc" and node.text:
                candidate = node.text.strip()
                if (
                    is_source_url(candidate, source)
                    and any(word in candidate.lower() for word in AUCTION_WORDS)
                    and robots.can_fetch(USER_AGENT, candidate)
                ):
                    urls.append(candidate)
                    if len(urls) >= MAX_PAGES_PER_SOURCE - 1:
                        return urls
    return urls


def notice_link_for(row, source):
    matches = []
    for cell in row:
        for link in cell["links"]:
            url = urllib.parse.urljoin(source["url"], link["href"])
            label = " ".join(link["text"]).lower()
            if (is_source_url(url, source) or is_allowed_notice_url(url)) and (
                url.lower().split("?", 1)[0].endswith(".pdf")
                or "notice" in label
                or "notice" in url.lower()
            ):
                matches.append(url)
    return next((url for url in matches if is_allowed_notice_url(url)), matches[0] if matches else "")


def detail_link_for(row, source, page_url=None):
    page_url = page_url or source["url"]
    for cell in row:
        for link in cell["links"]:
            url = urllib.parse.urljoin(page_url, link["href"])
            label = " ".join(link["text"]).lower()
            if (
                is_source_url(url, source)
                and not url.lower().split("?", 1)[0].endswith(".pdf")
                and any(word in label for word in ("view", "details", "more"))
            ):
                return url
    return ""


def notice_link_from_page(parser, page_url, source):
    matches = []
    for link in parser.links:
        url = urllib.parse.urljoin(page_url, link["href"])
        label = " ".join(link["text"]).lower()
        if not is_allowed_notice_url(url):
            continue
        is_pdf = url.lower().split("?", 1)[0].endswith(".pdf")
        if is_pdf or "sale notice" in label or "auction notice" in label or "e-auction notice" in label:
            matches.append(url)
    return matches[0] if matches else ""


def official_image_for(row, source, page_url):
    if not is_allowed_notice_url(source["url"]):
        return None
    for cell in row:
        for image in cell.get("images", []):
            image_description = f"{image['src']} {image['alt']}".lower()
            if any(word in image_description for word in ("logo", "icon", "banner", "captcha", "avatar", "seal")):
                continue
            image_url = urllib.parse.urljoin(page_url, image["src"])
            if is_allowed_notice_url(image_url):
                return {
                    "imageUrl": image_url,
                    "imageAlt": image["alt"][:160],
                    "imageSourceUrl": page_url,
                }
    return None


def parse_table_rows(parser, source, page_url=None):
    found = []
    page_url = page_url or source["url"]
    property_terms = ("propertydescription", "assetdescription", "nameofproperty", "propertyname", "property")
    date_terms = ("auctiondate", "auctionstartdate", "auctiondatetime", "dateofauction", "eauctiondate")
    for table in parser.tables:
        for header_position, header_row in enumerate(table[:-1]):
            headers = [cell_text(cell) for cell in header_row]
            property_column = column_index(headers, property_terms)
            date_column = column_index(headers, date_terms)
            if property_column is None or date_column is None:
                continue
            location_column = column_index(headers, ("location", "city", "district", "state"))
            state_column = column_index(headers, ("state", "statename"))
            bank_column = column_index(headers, ("bankname", "bank", "financialinstitution", "institution"))
            reserve_column = column_index(headers, ("reserveprice", "reserveamount", "upsetprice"))
            emd_column = column_index(headers, ("emd", "earnestmoneydeposit"))
            area_column = column_index(headers, ("area", "builtuparea"))
            for row in table[header_position + 1:]:
                values = [cell_text(cell) for cell in row]
                if max(property_column, date_column) >= len(values):
                    continue
                auction_date = parse_date(values[date_column])
                if not auction_date or auction_date.date() < datetime.now(timezone.utc).date():
                    continue
                notice_url = notice_link_for(row, {**source, "url": page_url})
                if not is_allowed_notice_url(notice_url):
                    notice_url = ""
                detail_url = detail_link_for(row, source, page_url) if not notice_url else ""
                if not notice_url and not detail_url:
                    continue
                prop = values[property_column].strip()
                if not prop or normalized(prop) in ("property", "propertydescription", "assetdescription"):
                    continue
                location = values[location_column] if location_column is not None and location_column < len(values) else ""
                state = values[state_column] if state_column is not None and state_column < len(values) else ""
                bank = values[bank_column] if bank_column is not None and bank_column < len(values) else source["bank"]
                reserve = values[reserve_column] if reserve_column is not None and reserve_column < len(values) else ""
                emd = values[emd_column] if emd_column is not None and emd_column < len(values) else ""
                area = values[area_column] if area_column is not None and area_column < len(values) else ""
                digest = hashlib.sha256(f"{notice_url or detail_url}|{auction_date.isoformat()}".encode()).hexdigest()[:12].upper()
                listing = {
                    "id": f"LIVE-{digest}",
                    "property": prop[:180],
                    "location": location[:160] or "See official notice",
                    "state": state or infer_state(f"{location} {prop}"),
                    "bank": bank or source["bank"],
                    "assetType": "Property",
                    "area": area or "See official notice",
                    "reservePrice": reserve or "See official notice",
                    "emd": emd or "See official notice",
                    "auctionDate": format_auction_date(auction_date, values[date_column]),
                    "auctionDateIso": auction_date.date().isoformat(),
                    "inspectionDate": "See official notice",
                    "possessionType": "See official notice",
                    "noticeUrl": notice_url,
                    "noticeSourceType": notice_source_type(notice_url) if notice_url else "",
                    "sourceUrl": source["url"],
                    "sourceName": source["name"],
                    "verificationLevel": "official-bank-listing" if is_allowed_notice_url(source["url"]) else "pending-official-notice",
                    "lastVerifiedAt": datetime.now(timezone.utc).isoformat(),
                    "isDemo": False,
                }
                image_details = official_image_for(row, source, page_url)
                if image_details:
                    listing.update(image_details)
                if detail_url:
                    listing["_detailUrl"] = detail_url
                found.append(listing)
    return found


def discover_source(source, robots_cache):
    status = {
        "name": source["name"],
        "url": source["url"],
        "available": False,
        "pagesChecked": 0,
        "pagesCheckedUrls": [],
        "tableRowsSeen": 0,
        "tableHeaders": [],
        "noticeFilesChecked": 0,
        "noticePdfsWithText": 0,
        "noticeParseDiagnostics": [],
        "noticeReadFailures": 0,
        "detailFetchFailures": 0,
        "unverifiedListingsRejected": 0,
        "listingsFound": 0,
    }
    parser_robots = robots_for(source, robots_cache)
    if not parser_robots.can_fetch(USER_AGENT, source["url"]):
        status["error"] = "robots.txt disallows the source page"
        return [], status

    pages = [source["url"]] + source.get("listingPages", []) + sitemap_pages(source, parser_robots)
    listings = []
    notice_count = 0
    visited = set()
    while pages and len(visited) < MAX_PAGES_PER_SOURCE:
        page_url = pages.pop(0)
        if page_url in visited:
            continue
        visited.add(page_url)
        if not parser_robots.can_fetch(USER_AGENT, page_url):
            continue
        try:
            final_url, content_type, content = fetch_url(page_url)
            if not is_source_url(final_url, source):
                status["error"] = "Source redirected outside its official domain"
                continue
            status["available"] = True
            status["pagesChecked"] += 1
            status["pagesCheckedUrls"].append(final_url)
            parser = ListingPageParser()
            parser.feed(content.decode("utf-8", errors="replace"))
            status["tableRowsSeen"] += sum(len(table) for table in parser.tables)
            for table in parser.tables:
                if table and len(status["tableHeaders"]) < 3:
                    status["tableHeaders"].append([cell_text(cell)[:60] for cell in table[0][:12]])
            table_listings = parse_table_rows(parser, source, final_url)
            processed_notice_urls = set()
            for listing in table_listings:
                detail_url = listing.pop("_detailUrl", "")
                if not detail_url:
                    processed_notice_urls.add(listing.get("noticeUrl", ""))
                    verified_listing = verify_listing_notice(listing, source, robots_cache, status)
                    if verified_listing:
                        listings.append(verified_listing)
                    else:
                        status["unverifiedListingsRejected"] += 1
                    continue
                try:
                    if not parser_robots.can_fetch(USER_AGENT, detail_url):
                        continue
                    time.sleep(0.35)
                    detail_final_url, _, detail_content = fetch_url(detail_url)
                    if not is_source_url(detail_final_url, source):
                        continue
                    detail_parser = ListingPageParser()
                    detail_parser.feed(detail_content.decode("utf-8", errors="replace"))
                    notice_url = notice_link_from_page(detail_parser, detail_final_url, source)
                    if not notice_url:
                        status["unverifiedListingsRejected"] += 1
                        continue
                    listing["noticeUrl"] = notice_url
                    listing["noticeSourceType"] = "official"
                    processed_notice_urls.add(notice_url)
                    if status["noticeFilesChecked"] >= MAX_NOTICES_PER_SOURCE:
                        status["unverifiedListingsRejected"] += 1
                        continue
                    verified_listing = verify_listing_notice(listing, source, robots_cache, status)
                    if verified_listing:
                        listings.append(verified_listing)
                    else:
                        status["unverifiedListingsRejected"] += 1
                except (urllib.error.URLError, OSError, ValueError):
                    status["detailFetchFailures"] += 1
                    continue

            for link in parser.links:
                notice_url = urllib.parse.urljoin(final_url, link["href"])
                link_label = " ".join(link["text"]).lower()
                if notice_url in processed_notice_urls:
                    continue
                if not is_source_url(notice_url, source) and not is_allowed_notice_url(notice_url):
                    continue
                if (
                    len(visited) + len(pages) < MAX_PAGES_PER_SOURCE
                    and is_source_url(notice_url, source)
                    and any(word in (notice_url + " " + link_label).lower() for word in AUCTION_WORDS)
                    and not notice_url.lower().split("?", 1)[0].endswith(".pdf")
                    and notice_url not in visited
                    and notice_url not in pages
                    and parser_robots.can_fetch(USER_AGENT, notice_url)
                ):
                    pages.append(notice_url)
                is_pdf = notice_url.lower().split("?", 1)[0].endswith(".pdf")
                looks_like_notice = is_pdf or ("notice" in link_label and any(word in link_label for word in ("sale", "auction", "e-auction")))
                if (
                    not looks_like_notice
                    or status["noticeFilesChecked"] >= MAX_NOTICES_PER_SOURCE
                    or notice_count >= MAX_NOTICES_PER_SOURCE
                    or not is_allowed_notice_url(notice_url)
                    or not is_allowed_notice_url(source["url"])
                ):
                    continue
                notice_robots = robots_for_url(notice_url, robots_cache)
                if not notice_robots.can_fetch(USER_AGENT, notice_url):
                    continue
                try:
                    time.sleep(0.35)
                    notice_final_url, notice_content_type, notice_content = fetch_url(notice_url)
                    if not is_allowed_notice_url(notice_final_url):
                        continue
                    status["noticeFilesChecked"] += 1
                    notice_text = extract_notice_text(notice_content, notice_content_type)
                    if notice_text:
                        status["noticePdfsWithText"] += 1
                        if len(status["noticeParseDiagnostics"]) < 4:
                            status["noticeParseDiagnostics"].append(notice_diagnostics(notice_text))
                        listing = parse_notice_text(notice_text, source, notice_final_url)
                        if listing:
                            listings.append(listing)
                    notice_count += 1
                except (urllib.error.URLError, OSError, ValueError):
                    continue
            time.sleep(0.35)
        except (urllib.error.URLError, OSError, ValueError) as error:
            status["error"] = str(error)[:180]
            continue

    unique = {listing["id"]: listing for listing in listings}
    status["listingsFound"] = len(unique)
    return list(unique.values()), status


def read_dataset():
    try:
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {"auctions": [], "isDemo": True}


def existing_live_listings(current, today):
    if current.get("isDemo", True):
        return []
    return [
        item for item in current.get("auctions", [])
        if not item.get("isDemo")
        and not item.get("id", "").startswith("DEMO-")
        and item.get("noticeSourceType") == "official"
        and item.get("verificationLevel") in ("official-bank-listing", "official-notice-text")
        and is_allowed_notice_url(item.get("noticeUrl", ""))
        and item.get("auctionDateIso", "9999-12-31") >= today.isoformat()
    ]


def run_collection():
    sources_data = json.loads(SOURCES_FILE.read_text(encoding="utf-8"))
    current = read_dataset()
    robots_cache = {}
    source_status = []
    discovered = []
    for source in sources_data["sources"]:
        try:
            listings, status = discover_source(source, robots_cache)
            discovered.extend(listings)
        except (urllib.error.URLError, OSError, ValueError) as error:
            status = {"name": source["name"], "url": source["url"], "available": False, "pagesChecked": 0, "listingsFound": 0, "error": str(error)[:180]}
        source_status.append(status)
        print(json.dumps(status, ensure_ascii=False))

    today = datetime.now(timezone.utc).date()
    old_live = existing_live_listings(current, today)
    combined = {item["id"]: item for item in old_live}
    combined.update({item["id"]: item for item in discovered})
    live_listings = list(combined.values())
    checked_at = datetime.now(timezone.utc).isoformat()

    if discovered:
        auctions = live_listings
        is_demo = False
        updated_at = checked_at
        note = (
            f"{len(discovered)} upcoming listing(s) were parsed from public bank/portal pages. "
            "Automatically extracted details may be incomplete; open and verify every original sale notice before relying on it."
        )
    elif live_listings:
        auctions = live_listings
        is_demo = False
        updated_at = current.get("updatedAt", checked_at)
        note = (
            "No new notices could be confirmed in this run. Showing previously collected future listings; "
            "verify each original notice and auction status directly with the issuing bank."
        )
    else:
        auctions = []
        is_demo = False
        updated_at = checked_at
        note = (
            "No upcoming listing could be verified against an official bank or auction-portal notice. "
            "No unverified or fictional properties are published."
        )

    output = {
        "updatedAt": updated_at,
        "checkedAt": checked_at,
        "collectionComplete": True,
        "isDemo": is_demo,
        "note": note,
        "sources": source_status,
        "auctions": auctions,
    }
    DATA_FILE.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"liveListings": len(live_listings), "newListings": len(discovered), "isDemo": is_demo}))
    return output


if __name__ == "__main__":
    run_collection()
