export const TOPIC_ORDER = [
  "News",
  "Education",
  "Business",
  "Ecommerce",
  "Gambling",
  "Adult",
] as const;

export type TopicName = typeof TOPIC_ORDER[number];

const KEYWORDS: Record<TopicName, string[]> = {
  News: [
    "news", "headline", "latest", "breaking", "article", "press", "media", "newspaper", "magazine",
    "tin tuc", "bao moi", "bao"
  ],
  Education: [
    "school", "university", "college", "academy", "course", "training", "education", "campus",
    "hoc", "giao duc"
  ],
  Business: [
    "business", "company", "enterprise", "consulting", "agency", "service", "finance", "solutions",
    "corporate", "firm"
  ],
  Ecommerce: [
    "shop", "store", "buy", "cart", "checkout", "product", "sale", "discount", "shipping", "order",
    "outlet", "mall"
  ],
  Gambling: [
    "casino", "bet", "betting", "sportsbook", "slot", "poker", "roulette", "blackjack", "judi",
    "togel", "sbobet", "wager", "gambling"
  ],
  Adult: [
    "adult", "porn", "xxx", "sex", "escort", "camgirl", "jav", "hentai", "video sex", "nude"
  ],
};

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s.-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyTopicFromText(text: string, domain = ""): TopicName[] {
  const raw = `${domain} ${text}`;
  const normalized = normalizeText(raw);

  const scores: Record<TopicName, number> = {
    News: 0,
    Education: 0,
    Business: 0,
    Ecommerce: 0,
    Gambling: 0,
    Adult: 0,
  };

  for (const topic of TOPIC_ORDER) {
    for (const kw of KEYWORDS[topic]) {
      if (normalized.includes(kw)) {
        scores[topic] += kw.length >= 6 ? 2 : 1;
      }
    }
  }

  return TOPIC_ORDER.filter((topic) => scores[topic] > 0);
}

export function mergeTopicHistory(topicLists: string[][]): string {
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const list of topicLists) {
    for (const topic of list) {
      if (!seen.has(topic)) {
        seen.add(topic);
        ordered.push(topic);
      }
    }
  }

  if (!ordered.length) {
    return "This page is available on the web!";
  }

  return ordered.join("");
}