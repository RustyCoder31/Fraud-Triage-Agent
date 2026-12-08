from typing import Literal
from pydantic import BaseModel, Field, field_validator


ALLOWED_PREFIXES = ("tx:", "prof:", "hist:", "dev:", "POL-")


class CitedClaim(BaseModel):
    statement: str = Field(..., description="The claim or statement being made.")
    source_id: str = Field(..., description="The unique identifier of the source document or policy.")

    @field_validator("source_id")
    @classmethod
    def validate_source_id(cls, v: str) -> str:
        if not any(v.startswith(prefix) for prefix in ALLOWED_PREFIXES):
            raise ValueError(f"source_id must start with one of {ALLOWED_PREFIXES}")
        return v

class InvestigationDossier(BaseModel):

    alert_tx_id: int = Field(..., description="The unique identifier of the alert transaction.")
    risk_level: Literal["low", "medium", "high"] = Field(..., description="The assessed risk level of the alert.")
    suggested_next_steps: Literal["Verify with customer", 
                                  "Escalate"] = Field(
                                      ..., description="Recommended next steps for the investigator.")
    summary: str = Field(..., description="A concise summary of the investigation findings.")
    evidence_for: list[CitedClaim] = Field(..., description="A list of cited claims with their sources.")
    evidence_against: list[CitedClaim] = Field(..., description="A list of cited claims against the alert with their sources.")
    missing_information: list[str] = Field(..., description="A list of any missing information that would aid in the investigation.")



def validate_citation(dossier: InvestigationDossier, issued_record_ids: set[str]) -> list[str]:

    combined_citations = {claim.source_id for claim in dossier.evidence_for + dossier.evidence_against}
    invalid_citations = [citation for citation in combined_citations if citation not in issued_record_ids]
    return invalid_citations