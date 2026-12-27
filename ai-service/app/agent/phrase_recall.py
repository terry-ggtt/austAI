"""Session-local extractive fallback. Store original evidence, never infer an entity or issue a call."""
import math
import re
import unicodedata
from collections import Counter

MAX_PASSAGES = 24
WIDTH = 112
# Eligibility filters are independent of campus domains. Do not keep requests as declarations.
REQUEST = re.compile(r"^(?:请|能否|可以帮|麻烦|帮我|给我|假如|假设|如果|要是)|[?？]|[吗呢么嘛]$")
PRIVATE = re.compile(r"\d{8,}|https?://|\S+@\S+|身份证|手机[号码]|口令|密码|验证码|密钥|学号|病历|诊断", re.I)
PARTS = re.compile(r"[a-z0-9]+|[一-鿿]+")
# Write requests must use the normal authenticated task pipeline.
WRITE = re.compile(r"提交|确认报名|帮我报名|帮我请假|添加课程|删除课程|撤销|代办|代报|代交")


def normalize(text):
    return unicodedata.normalize("NFKC", text).casefold()


def features(text):
    """Overlapping character n-grams and whole Latin identifiers, without a segmenter."""
    terms = set()
    for word in PARTS.findall(normalize(text)):
        if word.isascii():
            if len(word) >= 2:
                terms.add(word)
        else:
            for width in (2, 3):
                terms.update(word[i:i+width] for i in range(len(word)-width+1))
    return terms


def passages(clauses):
    """Rank bounded, overlapping windows by unique content and within-turn rarity."""
    counts = Counter(clauses)
    candidates = {}
    for clause, freq in counts.items():
        if len(clause) < 5 or REQUEST.search(clause) or PRIVATE.search(clause):
            continue
        for start in range(0, len(clause), WIDTH-32):
            window = clause[start:start+WIDTH]
            if len(window) >= 5:
                diversity = len(set(window)) / math.sqrt(len(window))
                candidates[window] = diversity / math.sqrt(freq)
            if start+WIDTH >= len(clause):
                break
    return sorted(candidates, key=candidates.get, reverse=True)[:2]


def overlap(query, shared):
    """Require topic support, not just a shared generic suffix."""
    return any(len(t) >= 3 or query.startswith(t) for t in shared)


def select(entries, question, hidden):
    """Local binary TF-IDF ranking. Prefer newer evidence when the topic is repeated."""
    query = normalize(question[:256]).strip()
    terms = features(query)
    if not terms or not entries:
        return None
    documents = [(row, features(row["text"])) for row in entries if row["turn"] not in hidden]
    df = Counter(term for _, words in documents for term in terms & words)
    ranking = []
    # Compare newest first. An extra boundary character in an older version
    # should not outweigh an update with the same leading topic. Keep older
    # passages eligible if they independently match a more specific query term.
    latest = {}
    for row, words in reversed(documents):
        common = words & terms
        if not overlap(query, common):
            continue
        head = normalize(row["text"])[:2]
        if head in common and query.startswith(head):
            if head in latest and latest[head] > row["turn"] and all(t in query[:3] for t in common):
                hidden.add(row["turn"])
                continue
            latest.setdefault(head, row["turn"])
        score = sum(math.log((len(documents)+1)/(df[t]+0.5)) for t in sorted(common))
        ranking.append((score, row["turn"], row))
    if not ranking:
        return None
    ranking.sort(key=lambda candidate: candidate[:2], reverse=True)
    best, _, result = ranking[0]
    if len(ranking) > 1 and ranking[1][0] >= best * .9:
        # Similar scores with distinct subjects are ambiguous.
        if result["turn"] == ranking[1][1] or normalize(result["text"])[:2] != normalize(ranking[1][2]["text"])[:2]:
            return None
    return result
