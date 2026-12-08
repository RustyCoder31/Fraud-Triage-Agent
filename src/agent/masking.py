import math
import re
import numpy as np

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
PHONE_RE = re.compile(r"(\+?\d[\d\s().-]{7,}\d)")


class MaskingSession:
    def __init__(self):
        self.forward_map: dict[str, str] = {}   # raw_val -> masked_val
        self.reverse_map: dict[str, str] = {}   # masked_val -> raw_val
        self._counters = {"ACC": 0, "DEV": 0, "DOM": 0}

    def mask_id(self, raw_val: str | None, prefix: str) -> str | None:
        if raw_val is None or raw_val == "unk":
            return raw_val
        key = f"{prefix}:{raw_val}"
        if key not in self.forward_map:
            self._counters[prefix] += 1
            alias = f"{prefix}_{self._counters[prefix]:03d}"
            self.forward_map[key] = alias
            self.reverse_map[alias] = raw_val
        return self.forward_map[key]

    def unmask_id(self, alias: str) -> str | None:
        return self.reverse_map.get(alias)

    def scrub_text(self, text: str) -> str:
        text = EMAIL_RE.sub("[REDACTED_EMAIL]", text)
        text = PHONE_RE.sub("[REDACTED_PHONE]", text)
        return text

    def sanitize_payload(self, obj):
        """Recursively converts NumPy/NaN to plain Python types and masks PII fields."""
        if isinstance(obj, dict):
            cleaned = {}
            for k, v in obj.items():
                if k == "account_id":
                    cleaned[k] = self.mask_id(v, "ACC")
                elif k == "device_id":
                    cleaned[k] = self.mask_id(v, "DEV")
                elif k == "email_domain":
                    cleaned[k] = self.mask_id(v, "DOM")
                elif k == "linked_accounts" and isinstance(v, list):
                    cleaned[k] = [self.mask_id(item, "ACC") for item in v]
                elif k == "analyst_notes" and isinstance(v, str):
                    cleaned[k] = self.scrub_text(v)
                else:
                    cleaned[k] = self.sanitize_payload(v)
            return cleaned

        if isinstance(obj, list):
            return [self.sanitize_payload(item) for item in obj]

        # Convert NumPy scalars & NaN to JSON-safe Python types
        if isinstance(obj, (np.integer,)):
            return int(obj)
        if isinstance(obj, (np.floating, float)):
            return None if math.isnan(float(obj)) else float(obj)
        if isinstance(obj, (np.bool_,)):
            return bool(obj)

        return obj
