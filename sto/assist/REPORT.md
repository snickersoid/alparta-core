# ASSIST module - 24/7 AI assistant and unified lead list for auto shops

Folder: sto/assist (index.js, engine.js, store.js, channels.js, llm.js, vin.js, schema.js, public/, test/). Tables sto_ast_*.
Cabinet: /sto/assist/ ("Leads and AI assistant" tab). Demo site with the widget: https://alparta.ru/sto/assist/demo

## How it works
- Brain (engine.js): one for all channels. Tools: price_search (sto_crm_services price list), free_slots and book (CRM bookings, source = channel), vin_decode/parts_check (the ALPARTA consultant engine vin.mjs, loaded via import, not a copy), order_status (only with a verified phone), escalate (the reception master).
- LLM chain: shared _shared/llmchain.cjs DeepSeek -> GLM -> Gemini. Claude is disabled in service chains (STO_ASSIST_CHAIN=deepseek,glm,gemini,claude enables it if the provider is configured). If all providers are unavailable: the client gets an honest reply, a lead is created and the owner is notified.
- Safeguards: prices only from the price list or a tool result (sums in the reply are checked, with regeneration), repair deadlines are never promised, injections in messages are ignored, daily message cap per cabinet (settings.daily_cap, default 3000), request limit per IP/session.
- Car status: the phone is verified by the messenger contact (Telegram/MAX: the contact belongs to the user). In the widget the phone cannot be verified, so the assistant offers the bot or hands over to the reception. Status sources: ctx.api.workorders (if the work-order module is connected: statusByPhone/listForClient/listByPhone) and CRM bookings.
- Leads: unified list sto_ast_leads, sources widget|telegram|max|phone|manual, funnel new -> work -> booked -> order -> closed (+ lost). A booking by the assistant sets booked, an escalation or a staff reply sets work, the "Create work order" button sets order (+ ctx.api.workorders.createFromLead/createFromBooking/create, if present). For other modules: ctx.api.assist.createLead(tenantId, {...}).
- A staff reply from the lead card goes to the client in their channel, the AI stays silent for 6 hours (the "Return AI" button resumes it).

## Connecting channels for a specific shop
1. Widget: the code is in the cabinet Settings (<script src="https://alparta.ru/sto/assist/widget.js" data-key="KEY">). The key is unique per cabinet.
2. Shop Telegram bot: @BotFather -> token -> Settings -> "Connect" (getMe check; the token is stored in `<STO_SECRETS_DIR>/sto-assist-tg-<id>.token`, mode 0600). This is a separate client-facing bot, not the management bot (bot module).
3. MAX, option A (bot): platform.max.ru cabinet -> bot -> token -> Settings -> "Connect" (platform-api.max.ru, `<STO_SECRETS_DIR>/sto-assist-max-<id>.token`).
4. MAX, option B (the shop's own account via QR): a separate account registry per tenant, a dedicated proxy per account, kept apart from any outreach tooling. The transport forwards incoming messages to POST /sto/api/assist/inbound (header x-sto-secret, the secret is issued by the cabinet: POST /sto/api/assist-cab/bridge-secret) and sends the reply back. The browser bridge itself is not included in this repository.
5. Do not run outreach from these accounts: they only reply to the shop's clients.

## Testing
- node test/sim.js "question" "question"  (temporary DB, real LLMs; CH=telegram EXT=1 for another channel; "CONTACT:+7978..." simulates a contact)
- node test/mock.js  (Telegram and MAX on mock servers)

## Rollback
STO_DISABLE=assist (or sto/disabled.json {"assist":true}) + restart the process.
