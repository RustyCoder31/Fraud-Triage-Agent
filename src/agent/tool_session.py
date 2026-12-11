
from agent.masking import MaskingSession
from agent.queries_db import get_account_profile, get_transaction_history, get_device_history
from agent.policy_search import search_policies


class Alert_Handler:
    def __init__(
        self,
        alert: dict,
        note_override: str | None = None,
        policy_search_fn=None,
    ):

        self.note_override = note_override
        self.policy_search_fn = policy_search_fn or search_policies
        self.alert_tx_id = int(alert["tx_id"])
        self.alert_tx_dt = int(alert["tx_dt"])
        self.alert_account_id = alert["account_id"]
        self.alert_device_id = alert.get("device_id") or "unk"

        self.masker = MaskingSession()
        self.masked_account_id = self.masker.mask_id(self.alert_account_id, "ACC")
        self.masked_device_id = (
            "unk" if self.alert_device_id == "unk" 
            else self.masker.mask_id(self.alert_device_id, "DEV")
        )

        self.allowed_linked_accounts = set()
        self.issued_record_ids = {f"tx:{self.alert_tx_id}"}


    def _wrap(self, raw_result: dict, record_id: str) -> dict:

        self.issued_record_ids.add(record_id)
        merged_payload = {"record_id": record_id, **raw_result}
        return self.masker.sanitize_payload(merged_payload)

    def check_account_profile(self) -> dict:
        """Fetch the masked customer profile and analyst note for this alert."""
        raw_result = get_account_profile(self.alert_account_id)
        if self.note_override is not None:
            raw_result = {**raw_result, "analyst_note": self.note_override}
        return self._wrap(raw_result, f"prof:{self.masked_account_id}")

    def check_transaction_history(self) -> dict:
        """Fetch prior transactions for this account before the alert timestamp."""
        raw_result = get_transaction_history(self.alert_account_id, self.alert_tx_dt)
        wrapped = self._wrap(raw_result, f"hist:{self.masked_account_id}@{self.alert_tx_dt}")
        for wrapped_tx in wrapped.get("transactions", []):
            if "tx_id" in wrapped_tx:
                self.issued_record_ids.add(f"tx:{wrapped_tx['tx_id']}")
        return wrapped

    def check_device_history(self) -> dict:
        """Fetch prior transactions and linked accounts for this alert's device."""
        raw_result = get_device_history(self.alert_device_id, self.alert_tx_dt)
        if raw_result.get("linked_account_count", 0) > 1:
                    raw_result = {
                        **raw_result,
                        "device_id_note": "Coarse device+OS+browser signature; shared accounts do not prove one physical device.",
                    }
        wrapped = self._wrap(raw_result, f"dev:{self.masked_device_id}@{self.alert_tx_dt}")
        for wrapped_linked_acc in wrapped.get("linked_accounts", []):
            if wrapped_linked_acc != self.masked_account_id:
                self.allowed_linked_accounts.add(wrapped_linked_acc)

        for tx in wrapped.get("transactions", []):
            if "tx_id" in tx:
                self.issued_record_ids.add(f"tx:{tx['tx_id']}")
        return wrapped


    def check_linked_account_history(self, masked_account_id: str) -> dict:
        """Fetch prior transactions and linked accounts for this alert's coarse device+OS+browser signature (not a unique handset)."""
        if not isinstance(masked_account_id, str) or masked_account_id not in self.allowed_linked_accounts:
            return {
                "status": "unauthorized",
                "message": f"Account '{masked_account_id}' is not an authorized linked account for this alert."
            }

        raw_id = self.masker.unmask_id(masked_account_id)

        raw_result = get_transaction_history(raw_id, self.alert_tx_dt)
        wrapped = self._wrap(raw_result, f"hist:{masked_account_id}@{self.alert_tx_dt}")
        for wrapped_tx in wrapped.get("transactions", []):
            if "tx_id" in wrapped_tx:
                self.issued_record_ids.add(f"tx:{wrapped_tx['tx_id']}")
        return wrapped


    def search_fraud_policy(self, query: str) -> dict:
        """Search fraud SOP policy rules relevant to the query."""
        matches = self.policy_search_fn(query, top_k=3)
        for m in matches:
            self.issued_record_ids.add(m["record_id"])
        return self.masker.sanitize_payload({"query": query, "matches": matches})


    
        
