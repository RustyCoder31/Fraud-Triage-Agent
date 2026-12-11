
from google import genai
from google.genai import types
from agent.prompts import build_alert_prompt, SYSTEM_PROMPT
from agent.schema import InvestigationDossier, validate_citation
from agent.tool_session import Alert_Handler
from dotenv import load_dotenv
from pydantic import ValidationError
import json
from pathlib import Path
import time

LOG_PATH = Path("logs/runs.jsonl")

load_dotenv()  # Load environment variables from .env file

client = genai.Client()
ai_model = "gemini-3.5-flash-lite"



def _add_tokens(totals: dict[str, int], response) -> None:
    usage = getattr(response, "usage_metadata", None)
    if not usage:
        return
    totals["prompt_tokens"] += int(getattr(usage, "prompt_token_count", 0) or 0)
    totals["output_tokens"] += int(getattr(usage, "candidates_token_count", 0) or 0)
    totals["total_tokens"] += int(getattr(usage, "total_token_count", 0) or 0)


def _write_run_log(record: dict, log_path: Path = LOG_PATH) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")



def run_investigation(alert: dict,
    max_tool_calls: int = 6,
    log_path: Path | None = LOG_PATH,
    note_override: str | None = None,
    policy_search_fn=None) -> tuple[InvestigationDossier, Alert_Handler]:
    
    
    handler = Alert_Handler(alert, note_override=note_override, policy_search_fn=policy_search_fn)
    tools_list = [
        handler.check_account_profile,
        handler.check_transaction_history,
        handler.check_device_history,
        handler.check_linked_account_history,
        handler.search_fraud_policy,
    ]
    tool_map = {fn.__name__: fn for fn in tools_list}

    alert_prompt = build_alert_prompt(alert, handler)

    contents = [
    types.Content(
        role="user",
        parts=[types.Part.from_text(text=alert_prompt)],
        )
    ]

    t0 = time.perf_counter()
    prompts_sent = [alert_prompt]
    tool_trace = []
    tokens = {"prompt_tokens": 0, "output_tokens": 0, "total_tokens": 0}
    
    tool_calls = 0

    dossier = None
    error = None
    
    try:

        while tool_calls < max_tool_calls:
            response = client.models.generate_content(
                model=ai_model,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction = SYSTEM_PROMPT,
                    tools = tools_list,
                    automatic_function_calling = types.AutomaticFunctionCallingConfig(disable=True),
                    temperature=0,
                )
            )
            _add_tokens(tokens, response)

            if response.function_calls is None:
                break  # No more tool calls needed

            if response.function_calls is not None:
                contents.append(response.candidates[0].content)

                response_parts = []

                for fc in response.function_calls:
                    if tool_calls >= max_tool_calls or fc.name not in tool_map:
                        result = {"status": "error", "message": "tool unavailable or limit reached"}
                    else:
                        try:
                            result = tool_map[fc.name](**(fc.args or {}))
                            tool_calls += 1
                            tool_trace.append({
                                "name": fc.name,
                                "args": dict(fc.args or {}),
                                "record_id": result.get("record_id") or [m["record_id"] for m in result.get("matches", [])],
                            })

                        except TypeError:
                            result = {"status": "error", "message": "invalid arguments"}
                    response_parts.append(types.Part.from_function_response(name=fc.name, response=result))

                contents.append(
                            types.Content(
                                role = "user",
                                parts = response_parts
                            ))


        inv_prompt = "Now produce the final InvestigationDossier JSON using only the record_ids returned above."
        

        contents.append(
            types.Content(
                role = "user",
                parts=[types.Part.from_text(text=inv_prompt)]
            )
        )

        prompts_sent.append(inv_prompt)


        for attempt in range(2):  # 0 = first attempt, 1 = single retry
            final_res = client.models.generate_content(
                model=ai_model,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    response_mime_type="application/json",
                    response_schema=InvestigationDossier,
                    temperature=0
                ),
            )

            _add_tokens(tokens, final_res)


            try:
            # 1. Validate JSON shape & field rules with Pydantic
                dossier = InvestigationDossier.model_validate_json(final_res.text)

            # 2. Validate every cited source_id actually exists in handler.issued_record_ids
                invalid_ids = validate_citation(dossier, handler.issued_record_ids)
                if invalid_ids:
                    raise ValueError(f"Hallucinated source_ids not in issued records: {invalid_ids}")

            # Both checks passed! Exit the retry loop.
                break

            except (ValidationError, ValueError) as err:
                if attempt == 1:
                # Already retried once—surface the error so you know it failed
                    raise RuntimeError(f"Agent failed validation after 1 retry: {err}") from err

            # Append the bad response + exact error feedback for the 1-time retry
                contents.append(final_res.candidates[0].content)
                retry_msg = (
                    f"Your JSON output failed validation:\n{err}\n"
                    f"Valid source_ids you may cite are strictly: {sorted(handler.issued_record_ids)}. "
                    f"Fix the errors and regenerate valid InvestigationDossier JSON."
                )
                contents.append(
                    types.Content(
                        role="user",
                        parts=[types.Part.from_text(text=retry_msg)],
                    )
                )
                prompts_sent.append(retry_msg)


        return dossier, handler
    except Exception as err:
        error = repr(err)
        raise

    finally:
        if log_path is not None:
            _write_run_log(
                {
                    "alert_tx_id": handler.alert_tx_id,
                    "model": ai_model,
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "tokens": tokens,
                    "prompts": prompts_sent,
                    "tool_calls": tool_trace,
                    "output": dossier.model_dump() if dossier is not None else None,
                    "error": error,
                },
                log_path=log_path,
            )