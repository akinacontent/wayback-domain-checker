import { classifyTopicFromText, mergeTopicHistory } from "./topic";

export type WaybackResult = {
  domain: string;
  age: string;
  first: string;
  last: string;
  topic: string;
  snapshot: string;
};

type CdxRow = [string, string?, string?, string?];

const AVAILABILITY_API = "https://archive.org/wayback/available";
const CDX_API = "https://web.archive.org/cdx/search/cdx";
const CURRENT_YEAR = new Date().getFullYear();

function cleanDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .trim();
}

function buildSnapshotLink(domain: string): string {
  return `https://web.archive.org/web/20260000000000*/${domain}`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }

  return res.json();
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }

  return res.text();
}

function extractYear(ts?: string): string {
  if (!ts || ts.length < 4) return "";
  const y = ts.slice(0, 4);
  return /^\d{4}$/.test(y) ? y : "";
}

function uniqueSortedYears(years: string[]): string[] {
  return [...new Set(years)]
    .filter((y) => /^\d{4}$/.test(y))
    .filter((y) => Number(y) >= 1996 && Number(y) <= CURRENT_YEAR + 1)
    .sort((a, b) => Number(a) - Number(b));
}

async function getYearsForHost(host: string): Promise<string[]> {
  const queries = [
    `${CDX_API}?url=${encodeURIComponent(host)}/*&output=json&fl=timestamp&collapse=timestamp:4&limit=5000`,
    `${CDX_API}?url=${encodeURIComponent(host)}/*&output=json&fl=timestamp&limit=5000`,
  ];

  for (const query of queries) {
    try {
      const data = await fetchJson<any[]>(query);
      if (Array.isArray(data) && data.length > 1) {
        const rows = data.slice(1) as [string][];
        const years = rows.map((row) => extractYear(row[0])).filter(Boolean);
        const cleaned = uniqueSortedYears(years);
        if (cleaned.length) return cleaned;
      }
    } catch {}
  }

  return [];
}

async function getFirstLastYears(domain: string): Promise<{ first: string; last: string; host: string }> {
  const rootYears = await getYearsForHost(domain);
  if (rootYears.length) {
    return {
      first: rootYears[0],
      last: rootYears[rootYears.length - 1],
      host: domain,
    };
  }

  const wwwHost = `www.${domain}`;
  const wwwYears = await getYearsForHost(wwwHost);
  if (wwwYears.length) {
    return {
      first: wwwYears[0],
      last: wwwYears[wwwYears.length - 1],
      host: wwwHost,
    };
  }

  return { first: "", last: "", host: domain };
}

async function getLatestSnapshot(domain: string): Promise<{ timestamp: string; url: string } | null> {
  const variants = [
    `https://${domain}`,
    `http://${domain}`,
    `https://www.${domain}`,
    `http://www.${domain}`,
  ];

  for (const url of variants) {
    try {
      const data = await fetchJson<any>(`${AVAILABILITY_API}?url=${encodeURIComponent(url)}`);
      const snap = data?.archived_snapshots?.closest;
      if (snap?.available && snap?.timestamp && snap?.url) {
        return { timestamp: snap.timestamp, url: snap.url };
      }
    } catch {}
  }

  return null;
}

function extractUsefulText(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i
  );

  const title = titleMatch?.[1] ?? "";
  const metaDesc = metaDescMatch?.[1] ?? "";

  const bodyText = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 1200);

  return `${title} ${metaDesc} ${bodyText}`.trim();
}

function pickYearBuckets(firstYear: number, lastYear: number): number[] {
  if (!firstYear || !lastYear || lastYear < firstYear) return [];

  const years = new Set<number>();
  years.add(firstYear);
  years.add(lastYear);

  const span = lastYear - firstYear;
  if (span >= 2) {
    years.add(firstYear + Math.floor(span * 0.25));
    years.add(firstYear + Math.floor(span * 0.5));
    years.add(firstYear + Math.floor(span * 0.75));
  }

  return [...years].sort((a, b) => a - b);
}

function extractYearFromTimestamp(ts: string): number | null {
  const y = Number(ts.slice(0, 4));
  return Number.isFinite(y) ? y : null;
}

function extractPathFromOriginal(originalUrl: string): string {
  try {
    const withProto = /^https?:\/\//i.test(originalUrl) ? originalUrl : `http://${originalUrl}`;
    const u = new URL(withProto);
    return `${u.hostname}${u.pathname}`.toLowerCase();
  } catch {
    return originalUrl.toLowerCase();
  }
}

async function getTopicRowsForHost(host: string): Promise<CdxRow[]> {
  const query =
    `${CDX_API}?url=${encodeURIComponent(host)}/*` +
    `&output=json` +
    `&fl=timestamp,original,statuscode,mimetype` +
    `&filter=statuscode:200` +
    `&filter=mimetype:text/html` +
    `&collapse=urlkey` +
    `&limit=500`;

  try {
    const data = await fetchJson<any[]>(query);
    if (Array.isArray(data) && data.length > 1) {
      return data.slice(1) as CdxRow[];
    }
  } catch {}

  return [];
}

async function getUrlHistoryTopics(host: string, domain: string, firstYear: number, lastYear: number): Promise<string> {
  const rows = await getTopicRowsForHost(host);
  if (!rows.length) return "";

  const targetYears = pickYearBuckets(firstYear, lastYear);
  const topicLists: string[][] = [];

  const domainHints = classifyTopicFromText("", domain);
  if (domainHints.length) {
    topicLists.push(domainHints);
  }

  for (const year of targetYears) {
    const yearRows = rows.filter((row) => extractYearFromTimestamp(row[0] || "") === year);

    let selectedRows = yearRows;
    if (!selectedRows.length) {
      selectedRows = rows.filter((row) => {
        const y = extractYearFromTimestamp(row[0] || "");
        return y !== null && Math.abs(y - year) <= 1;
      });
    }

    if (!selectedRows.length) continue;

    const sample = selectedRows.slice(0, 30);
    const joinedPaths = sample.map((row) => extractPathFromOriginal(row[1] || "")).join(" ");
    const topics = classifyTopicFromText(joinedPaths, domain);

    if (topics.length) {
      topicLists.push(topics);
    }
  }

  return mergeTopicHistory(topicLists);
}

async function getTopicFromLatestSnapshot(domain: string, latestUrl?: string): Promise<string> {
  try {
    const hints = classifyTopicFromText("", domain);
    if (hints.length) {
      return mergeTopicHistory([hints]);
    }

    if (!latestUrl) {
      return "This page is available on the web!";
    }

    const html = await fetchText(latestUrl);
    const compactText = extractUsefulText(html);
    const topics = classifyTopicFromText(compactText, domain);

    return mergeTopicHistory([topics]);
  } catch {
    return "This page is available on the web!";
  }
}

export async function checkDomain(domainInput: string): Promise<WaybackResult> {
  const domain = cleanDomain(domainInput);

  if (!domain) {
    return {
      domain: "",
      age: "",
      first: "",
      last: "",
      topic: "This page is available on the web!",
      snapshot: "",
    };
  }

  const snapshot = buildSnapshotLink(domain);

  const [{ first: rawFirst, last: rawLast, host }, latestSnap] = await Promise.all([
    getFirstLastYears(domain),
    getLatestSnapshot(domain),
  ]);

  let first = rawFirst;
  let last = rawLast;

  if (first && last && Number(first) > Number(last)) {
    [first, last] = [last, first];
  }

  let age = "";
  if (first && last) {
    age = String(Number(last) - Number(first));
  }

  let topic = "This page is available on the web!";

  if (first && last) {
    const urlTopic = await getUrlHistoryTopics(host, domain, Number(first), Number(last));
    if (urlTopic && urlTopic !== "This page is available on the web!") {
      topic = urlTopic;
    } else {
      topic = await getTopicFromLatestSnapshot(domain, latestSnap?.url);
    }
  } else {
    topic = await getTopicFromLatestSnapshot(domain, latestSnap?.url);
  }

  return {
    domain,
    age,
    first,
    last,
    topic,
    snapshot,
  };
}