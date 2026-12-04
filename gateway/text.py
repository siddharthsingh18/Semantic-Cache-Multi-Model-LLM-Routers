"""Tokenising + a from-scratch TF-IDF embedder (offline, no API key)."""
import math
import re
from collections import Counter

import numpy as np

STOP = set("a an the and or of to in on for at by is are be it this that with as do does did i we my our me us you your can "
           "what which how".split())


def words(text):
    return re.findall(r"[a-z0-9]+", text.lower())


def tokens(text):
    out = []
    for w in words(text):
        if w in STOP:
            continue
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return out


def approx_tokens(text):
    """Rough LLM token count (about 1.3 tokens per word), used for cost estimates."""
    return max(1, round(len(text.split()) * 1.3))


class Embedder:
    def fit(self, texts):
        df = Counter()
        for t in texts:
            df.update(set(tokens(t)))
        vocab = sorted(df)
        self.index = {w: i for i, w in enumerate(vocab)}
        n = len(texts)
        self.idf = np.array([math.log((1 + n) / (1 + df[w])) + 1 for w in vocab])
        return self

    def embed(self, text):
        v = np.zeros(len(self.index))
        for w, c in Counter(tokens(text)).items():
            j = self.index.get(w)
            if j is not None:
                v[j] = (1 + math.log(c)) * self.idf[j]
        n = np.linalg.norm(v)
        return v / n if n else v


_PRE = ["hi, ", "hello! ", "hey team, ", "quick one: ", "good morning. "]
_POST = [" thanks", " thank you!", " thx", " (asking for my manager)", " - urgent"]


def normalise(text):
    """Map a user's message back to the canonical phrasing, ONLY to look up the simulation's
    ground truth (which answer is correct). The router and cache never see this."""
    t = text.strip().lower()
    for p in _PRE:
        if t.startswith(p):
            t = t[len(p):]
    for p in _POST:
        if t.endswith(p):
            t = t[: -len(p)]
    return t.replace("?", "").strip()
