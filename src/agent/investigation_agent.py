
from google import genai
from google.genai import types
from agent.prompts import build_alert_prompt, SYSTEM_PROMPT
from agent.schema import InvestigationDossier, validate_citation
from agent.tool_session import Alert_Handler
from dotenv import load_dotenv
from pydantic import ValidationError


load_dotenv()  # Load environment variables from .env file

client = genai.Client()
ai_model = "gemini-3-flash-preview"





def run_investigation(alert: dict, max_tool_calls: int = 6) -> tuple[InvestigationDossier, Alert_Handler]:
    handler = Alert_Handler(alert)
    tools_list = [
        handler.check_account_profile,
        handler.check_transaction_history,
        handler.check_device_history,
        handler.check_linked_account_history,
        handler.search_fraud_policy,
    ]
    tool_map = {fn.__name__: fn for fn in tools_list}

    contents = [
    types.Content(
        role="user",
        parts=[types.Part.from_text(text=build_alert_prompt(alert, handler))],
    )
]
    
    tool_calls = 0

    while tool_calls < max_tool_calls:
        response = client.models.generate_content(
            model=ai_model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction = SYSTEM_PROMPT,
                tools = tools_list,
                automatic_function_calling = types.AutomaticFunctionCallingConfig(disable=True)
            )
        )

        if response.function_calls is None:
            break  # No more tool calls needed

        if response.function_calls is not None:
            contents.append(response.candidates[0].content)

            response_parts = []

            for fc in response.function_calls:

                if tool_calls >= max_tool_calls: break

                if fc.name not in tool_map:
                    raise ValueError(f"Unknown tool called: {fc.name}")

                result = tool_map[fc.name](**(fc.args or {}))
                tool_calls+=1
                response_parts.append(
                    types.Part.from_function_response(name=fc.name, response=result)
                )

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

    dossier = None
    for attempt in range(2):  # 0 = first attempt, 1 = single retry
        final_res = client.models.generate_content(
            model=ai_model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                response_mime_type="application/json",
                response_schema=InvestigationDossier,
            ),
        )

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

    return dossier, handler