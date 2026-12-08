import re
from pathlib import Path
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
import faiss
from sentence_transformers import SentenceTransformer

POLICY_PATH = Path("data/policies/SOPs.md")

# 1. Module-level cache variables (start empty)
_MODEL = None
_POLICIES = None
_INDEX = None

def load_policies() -> list[dict]:
    policies = []
    text = POLICY_PATH.read_text(encoding="utf-8")

    for line in text.splitlines():
        line = line.strip()
        match = re.search(r"\[(POL-\d+)\]", line)
        if match:
            policy_id = match.group(1)                  # Extracts "POL-01"
            clean_text = line.lstrip("- ").replace("**", "")  # Removes markdown bullets/stars
            policies.append({
                "record_id": policy_id,
                "text": clean_text
            })

    return policies



def _get_index():
    global _MODEL, _POLICIES, _INDEX

    if _INDEX is None:
        _MODEL = SentenceTransformer("BAAI/bge-small-en-v1.5")
        _POLICIES = load_policies()

        texts = [p["text"] for p in _POLICIES]
        embeddings = _MODEL.encode(
            texts,
            normalize_embeddings=True,
            convert_to_numpy=True,
        ).astype("float32")

        dim = embeddings.shape[1]
        _INDEX = faiss.IndexFlatIP(dim)
        _INDEX.add(embeddings)

    # 3. Every later call jumps straight here (~2 ms)
    return _MODEL, _POLICIES, _INDEX


def search_policies(query: str, top_k: int = 3) -> list[dict]:

    model , policies , index = _get_index()
    prefixed_query = f"Represent this sentence for searching relevant passages: {query}"

    q_vec = model.encode(
        [prefixed_query], 
        normalize_embeddings=True, 
        convert_to_numpy=True
    ).astype("float32")

    scores, indices = index.search(q_vec, top_k)

    results = []
    for idx, score in zip(indices[0], scores[0]):
        if score > 0:
            results.append({
                "record_id": policies[idx]["record_id"],
                "score": round(float(score), 3),
                "text": policies[idx]["text"],
            })
        if idx == -1: continue

    return results
