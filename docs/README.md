# Docs index

Source of truth is the code and `tests/`. Start with `NURSING_V2_RULES.md` for current nursing behavior (pricing, assignment). Run `npm test` to verify it.

Status below comes from a content scan (what each file covers), not an endpoint-by-endpoint check. Files are kept in place so old links keep working.

## Current
- `NURSING_V2_RULES.md`: nursing pricing and assignment rules.

## General, not nursing-specific (likely still valid, not re-verified against v2)
- `backend_fcm_guide.md`, `notifications_api_docs.md`, `IM.md`, `CHAT_FLUTTER_GUIDE.md`, `DASHBOARD_CHAT_INTEGRATION_GUIDE.md`, `SUPPORT_MESSAGES_GUIDE.md`, `REVIEWS_GUIDE.md`

## Legacy (written for the doctor/AI product, which is switched off by feature flags; nursing v2 changes are not reflected)
- `API_DOCUMENTATION.md`, `STAFF_DASHBOARD_GUIDE.md`, `PATIENT_MANAGEMENT_FRONTEND_GUIDE.md`, `PROVIDER_PROFILE_UPDATE_FRONTEND_GUIDE.md`, `Doctor&Nurse_DASHBOARD.md`, `FLUTTER_API_GUIDE.md`, `FLUTTER_API_GUIDE_EXTENDED.md`, `SEARCH_ENDPOINTS.md`, `SEARCH_FILTER.md`, `book.md`, `mm.md`

Where a legacy guide conflicts with `NURSING_V2_RULES.md` or the code, the rules file and the code win. Nursing pricing in particular (fixed visit fee, locked quote, km bonus split) is not described in the legacy guides.
